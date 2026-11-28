package ma.emsi.reclamations.claim.live;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import ma.emsi.reclamations.claim.live.SseTestClient.Caller;
import ma.emsi.reclamations.claim.live.SseTestClient.Event;
import ma.emsi.reclamations.claim.live.SseTestClient.Stream;
import ma.emsi.reclamations.claim.security.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/**
 * Flux SSE (étape R), avec un vrai serveur HTTP (port aléatoire) et un vrai client : ouverture,
 * refus d'accès (mêmes codes que le détail), signal de présence, nettoyage, limite par utilisateur,
 * expiration du jeton. Délais raccourcis (signal toutes les 300 ms). Ids 80 000+ (H2 partagé).
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "claims.live.heartbeat=300ms",
        "claims.live.max-streams-per-user=2"
})
class ClaimStreamIntegrationTest {

    private static final AtomicLong IDS = new AtomicLong(80_000);
    private static final Duration WAIT = Duration.ofSeconds(5);

    @LocalServerPort
    private int port;

    @Autowired
    private ClaimStreamRegistry registry;

    private SseTestClient api;
    private Caller client;

    @BeforeEach
    void setUp() {
        api = new SseTestClient("http://localhost:" + port);
        client = caller(UserRole.CLIENT);
    }

    private static Caller caller(UserRole role) {
        return new Caller(IDS.incrementAndGet(), role);
    }

    private long createClaim(Caller owner) throws Exception {
        JsonNode created = api.post(owner, "/api/claims",
                Map.of("title", "Facture en double", "description", "Le montant a été prélevé deux fois."), 201);
        return created.get("id").asLong();
    }

    @Test
    void ownerOpensTheStreamAndReceivesReady() throws Exception {
        long claimId = createClaim(client);
        try (Stream stream = api.open(client, claimId)) {
            assertThat(stream.response.headers().firstValue("Content-Type")).hasValueSatisfying(
                    type -> assertThat(type).startsWith("text/event-stream"));
            assertThat(stream.response.headers().firstValue("X-Accel-Buffering")).contains("no");
            Event ready = stream.next(WAIT);
            assertThat(ready.name()).isEqualTo("ready");
            assertThat(ready.json().get("claimId").asLong()).isEqualTo(claimId);
            assertThat(registry.openStreams(claimId)).isEqualTo(1);
        }
    }

    @Test
    void anotherClientOrAnUnrelatedAgentGetsTheSame404AsTheDetail() throws Exception {
        long claimId = createClaim(client);
        Caller otherClient = caller(UserRole.CLIENT);
        Caller agentWithoutService = caller(UserRole.AGENT);

        for (Caller stranger : new Caller[] {otherClient, agentWithoutService}) {
            HttpResponse<String> detail = api.getRaw(stranger.on("http://localhost:" + port, "/api/claims/" + claimId).GET());
            HttpResponse<String> stream = api.getRaw(stranger.on("http://localhost:" + port, "/api/claims/" + claimId + "/stream")
                    .header("Accept", "text/event-stream, application/json").GET());
            assertThat(detail.statusCode()).isEqualTo(404);
            assertThat(stream.statusCode()).isEqualTo(404);
            JsonNode streamError = SseTestClient.JSON.readTree(stream.body());
            JsonNode detailError = SseTestClient.JSON.readTree(detail.body());
            assertThat(streamError.get("message")).as("même message que le détail").isEqualTo(detailError.get("message"));
            assertThat(streamError.get("status").asInt()).isEqualTo(404);
        }
        // Accept limité à text/event-stream (cas d'un client qui n'annonce pas JSON) : toujours 404.
        HttpResponse<String> sseOnly = api.getRaw(otherClient.on("http://localhost:" + port, "/api/claims/" + claimId + "/stream")
                .header("Accept", "text/event-stream").GET());
        assertThat(sseOnly.statusCode()).isEqualTo(404);
        assertThat(registry.openStreams(claimId)).isZero();
    }

    @Test
    void missingIdentityHeadersGive401AndUnknownClaim404() throws Exception {
        long claimId = createClaim(client);
        HttpResponse<String> anonymous = api.getRaw(java.net.http.HttpRequest.newBuilder(
                java.net.URI.create("http://localhost:" + port + "/api/claims/" + claimId + "/stream"))
                .header("Accept", "text/event-stream, application/json").GET());
        assertThat(anonymous.statusCode()).isEqualTo(401);
        HttpResponse<String> unknown = api.getRaw(caller(UserRole.ADMIN).on("http://localhost:" + port, "/api/claims/999999/stream")
                .header("Accept", "text/event-stream, application/json").GET());
        assertThat(unknown.statusCode()).isEqualTo(404);
    }

    @Test
    void heartbeatIsSentRegularly() throws Exception {
        long claimId = createClaim(client);
        try (Stream stream = api.open(client, claimId)) {
            stream.next(WAIT); // ready
            assertThat(stream.nextPing(WAIT).data()).isEqualTo("ping");
            assertThat(stream.nextPing(WAIT).data()).isEqualTo("ping");
        }
    }

    @Test
    void disconnectedStreamsAreCleanedUp() throws Exception {
        long claimId = createClaim(client);
        Stream stream = api.open(client, claimId);
        stream.next(WAIT);
        assertThat(registry.openStreams(claimId)).isEqualTo(1);

        stream.close(); // onglet fermé
        // Détecté à la prochaine écriture (signal de présence) : le flux disparaît du registre.
        await().atMost(WAIT).until(() -> registry.openStreams(claimId) == 0);
    }

    @Test
    void perUserLimitClosesTheOldestStream() throws Exception {
        long claimId = createClaim(client);
        try (Stream first = api.open(client, claimId);
             Stream second = api.open(client, claimId)) {
            first.next(WAIT);
            second.next(WAIT);
            try (Stream third = api.open(client, claimId)) {
                third.next(WAIT);
                Event replaced = first.next(WAIT);
                assertThat(replaced.name()).isEqualTo("replaced");
                assertThat(first.awaitEnd(WAIT)).isTrue();
                assertThat(registry.openStreams(claimId)).isEqualTo(2);
            }
        }
    }

    @Test
    void streamClosesWhenTheTokenExpires() throws Exception {
        long claimId = createClaim(client);
        String expiresAt = String.valueOf(Instant.now().plusSeconds(1).getEpochSecond());
        try (Stream stream = api.open(client, claimId, ClaimStreamController.TOKEN_EXPIRES_HEADER, expiresAt)) {
            assertThat(stream.next(WAIT).name()).isEqualTo("ready");
            assertThat(stream.next(WAIT).name()).isEqualTo("token-expired");
            assertThat(stream.awaitEnd(WAIT)).isTrue();
        }
        await().atMost(WAIT).until(() -> registry.openStreams(claimId) == 0);
    }

    @Test
    void alreadyExpiredTokenGives401() throws Exception {
        long claimId = createClaim(client);
        HttpResponse<String> response = api.getRaw(client.on("http://localhost:" + port, "/api/claims/" + claimId + "/stream")
                .header("Accept", "text/event-stream, application/json")
                .header(ClaimStreamController.TOKEN_EXPIRES_HEADER, String.valueOf(Instant.now().minusSeconds(5).getEpochSecond()))
                .GET());
        assertThat(response.statusCode()).isEqualTo(401);
        assertThat(SseTestClient.JSON.readTree(response.body()).get("message").asText()).isEqualTo("Jeton invalide ou expiré");
        assertThat(registry.openStreams(claimId)).isZero();
    }

    @Test
    void invalidExpiryHeaderIsIgnored() {
        assertThat(ClaimStreamController.parseEpochSeconds("demain")).isNull();
        assertThat(ClaimStreamController.parseEpochSeconds(" ")).isNull();
        assertThat(ClaimStreamController.parseEpochSeconds("1700000000")).isEqualTo(Instant.ofEpochSecond(1_700_000_000));
    }
}
