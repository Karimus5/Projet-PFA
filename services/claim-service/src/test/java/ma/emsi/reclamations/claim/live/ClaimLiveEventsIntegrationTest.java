package ma.emsi.reclamations.claim.live;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.http.HttpRequest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import ma.emsi.reclamations.claim.live.SseTestClient.Caller;
import ma.emsi.reclamations.claim.live.SseTestClient.Event;
import ma.emsi.reclamations.claim.live.SseTestClient.Stream;
import ma.emsi.reclamations.claim.security.UserRole;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;

/**
 * Événements du flux après les actions réelles de l'API (étape R) : diffusion après commit,
 * filtrage par destinataire (interne → staff seulement), aucun contenu, révocation de l'accès.
 * Même configuration que ClaimStreamIntegrationTest (contexte partagé). Ids 85 000+.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "claims.live.heartbeat=300ms",
        "claims.live.max-streams-per-user=2"
})
class ClaimLiveEventsIntegrationTest {

    private static final AtomicLong IDS = new AtomicLong(85_000);
    private static final Duration WAIT = Duration.ofSeconds(5);
    private static final String SECRET = "Note interne confidentielle 7f3a";
    private static final String PUBLIC_TEXT = "Réponse publique au client 91bd";

    @LocalServerPort
    private int port;

    private SseTestClient api;
    private Caller admin;
    private Caller client;
    private Caller agent;
    private long billingServiceId;
    private long billingCategoryId;
    private final List<Stream> streams = new ArrayList<>();

    @BeforeEach
    void setUp() throws Exception {
        api = new SseTestClient("http://localhost:" + port);
        admin = caller(UserRole.ADMIN);
        client = caller(UserRole.CLIENT);
        agent = caller(UserRole.AGENT);
        billingServiceId = idByName(api.get(admin, "/api/claims/services", 200), "Facturation");
        billingCategoryId = idByName(api.get(admin, "/api/claims/categories", 200), "Facturation");
        attach(agent);
    }

    @org.junit.jupiter.api.AfterEach
    void closeStreams() throws Exception {
        for (Stream stream : streams) {
            stream.close();
        }
    }

    private static Caller caller(UserRole role) {
        return new Caller(IDS.incrementAndGet(), role);
    }

    private static long idByName(JsonNode list, String name) {
        for (JsonNode item : list) {
            if (name.equals(item.get("name").asText())) {
                return item.get("id").asLong();
            }
        }
        throw new AssertionError("Introuvable : " + name);
    }

    private void attach(Caller agentToAttach) throws Exception {
        api.post(admin, "/api/claims/admin/services/" + billingServiceId + "/agents",
                Map.of("agentId", agentToAttach.id(), "agentName", "Agent " + agentToAttach.id()), 201);
    }

    /** Réclamation du client, classée Facturation et affectée à l'agent (statut ASSIGNED). */
    private long assignedClaim() throws Exception {
        long id = api.post(client, "/api/claims",
                Map.of("title", "Double prélèvement", "description", "Prélevé deux fois ce mois-ci."), 201).get("id").asLong();
        api.put(admin, "/api/claims/" + id + "/classification",
                Map.of("categoryId", billingCategoryId, "serviceId", billingServiceId), 200);
        api.put(admin, "/api/claims/" + id + "/assignment",
                Map.of("serviceId", billingServiceId, "agentId", agent.id()), 200);
        return id;
    }

    private Stream open(Caller caller, long claimId) throws Exception {
        Stream stream = api.open(caller, claimId);
        streams.add(stream);
        assertThat(stream.next(WAIT).name()).isEqualTo("ready");
        return stream;
    }

    private static void assertLight(Event event, long claimId) {
        JsonNode data = event.json();
        assertThat(data.get("claimId").asLong()).isEqualTo(claimId);
        assertThat(data.get("type").asText()).isEqualTo(event.name());
        List<String> fields = new ArrayList<>();
        data.fieldNames().forEachRemaining(fields::add);
        assertThat(fields).isSubsetOf("type", "claimId", "itemId");
        assertThat(event.data()).doesNotContain(SECRET).doesNotContain(PUBLIC_TEXT);
    }

    @Test
    void publicCommentReachesEveryoneWithoutItsContent() throws Exception {
        long claimId = assignedClaim();
        Stream clientStream = open(client, claimId);
        Stream adminStream = open(admin, claimId);

        long commentId = api.post(agent, "/api/claims/" + claimId + "/comments",
                Map.of("content", PUBLIC_TEXT, "internal", false), 201).get("id").asLong();

        for (Stream stream : List.of(clientStream, adminStream)) {
            Event event = stream.next(WAIT);
            assertThat(event.name()).isEqualTo("comment-added");
            assertLight(event, claimId);
            assertThat(event.json().get("itemId").asLong()).isEqualTo(commentId);
        }
    }

    @Test
    void internalCommentNeverReachesTheClient() throws Exception {
        long claimId = assignedClaim();
        Stream clientStream = open(client, claimId);
        Stream agentStream = open(agent, claimId);
        Stream adminStream = open(admin, claimId);

        api.post(agent, "/api/claims/" + claimId + "/comments", Map.of("content", SECRET, "internal", true), 201);

        for (Stream staff : List.of(agentStream, adminStream)) {
            Event event = staff.next(WAIT);
            assertThat(event.name()).isEqualTo("comment-added");
            assertLight(event, claimId);
        }
        // Le flux du client reste vivant (pings) mais ne reçoit AUCUN événement.
        assertThat(clientStream.drain(Duration.ofMillis(1500))).isEmpty();
        assertThat(clientStream.nextPing(WAIT).data()).isEqualTo("ping");
    }

    @Test
    void statusChangeAndAttachmentAreBroadcast() throws Exception {
        long claimId = assignedClaim();
        Stream clientStream = open(client, claimId);

        api.patch(agent, "/api/claims/" + claimId + "/status", Map.of("status", "IN_PROGRESS"), 200);
        Event status = clientStream.next(WAIT);
        assertThat(status.name()).isEqualTo("status-changed");
        assertLight(status, claimId);

        long attachmentId = upload(client, claimId);
        Event attachment = clientStream.next(WAIT);
        assertThat(attachment.name()).isEqualTo("attachment-added");
        assertLight(attachment, claimId);
        assertThat(attachment.json().get("itemId").asLong()).isEqualTo(attachmentId);
    }

    @Test
    void complementIsBroadcastAsClaimUpdated() throws Exception {
        long claimId = assignedClaim();
        Stream agentStream = open(agent, claimId);
        api.post(client, "/api/claims/" + claimId + "/complements", Map.of("text", "Référence du prélèvement : 4521."), 200);
        Event event = agentStream.next(WAIT);
        assertThat(event.name()).isEqualTo("claim-updated");
        assertLight(event, claimId);
    }

    @Test
    void reassignmentRevokesTheStreamOfAnAgentWhoNoLongerSeesTheClaim() throws Exception {
        long claimId = assignedClaim();
        Stream oldAgentStream = open(agent, claimId);
        Stream clientStream = open(client, claimId);

        // L'ancien agent quitte le service, puis la réclamation est confiée à un autre agent :
        // il ne la voit plus (ni affectée, ni dans ses services).
        api.send(admin.on("http://localhost:" + port, "/api/claims/admin/services/" + billingServiceId
                + "/agents/" + agent.id()).DELETE(), 204);
        Caller newAgent = caller(UserRole.AGENT);
        attach(newAgent);
        api.put(admin, "/api/claims/" + claimId + "/assignment",
                Map.of("serviceId", billingServiceId, "agentId", newAgent.id()), 200);

        assertThat(oldAgentStream.next(WAIT).name()).isEqualTo("access-revoked");
        assertThat(oldAgentStream.awaitEnd(WAIT)).isTrue();
        assertThat(clientStream.next(WAIT).name()).isEqualTo("assignment-changed");
        // Et il ne peut plus le rouvrir (même 404 que le détail).
        assertThat(api.getRaw(agent.on("http://localhost:" + port, "/api/claims/" + claimId + "/stream")
                .header("Accept", "text/event-stream, application/json").GET()).statusCode()).isEqualTo(404);
    }

    @Test
    void failedActionPublishesNothing() throws Exception {
        long claimId = assignedClaim();
        Stream clientStream = open(client, claimId);
        // Transition interdite (ASSIGNED → RESOLVED) : 409, rien n'est diffusé.
        api.patch(agent, "/api/claims/" + claimId + "/status", Map.of("status", "RESOLVED"), 409);
        assertThat(clientStream.drain(Duration.ofMillis(1000))).isEmpty();
    }

    private long upload(Caller caller, long claimId) throws Exception {
        String boundary = "----live" + System.nanoTime();
        byte[] pdf = "%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF".getBytes(StandardCharsets.US_ASCII);
        String head = "--" + boundary + "\r\nContent-Disposition: form-data; name=\"files\"; filename=\"preuve.pdf\"\r\n"
                + "Content-Type: application/pdf\r\n\r\n";
        String tail = "\r\n--" + boundary + "--\r\n";
        byte[] body = new byte[head.length() + pdf.length + tail.length()];
        System.arraycopy(head.getBytes(StandardCharsets.US_ASCII), 0, body, 0, head.length());
        System.arraycopy(pdf, 0, body, head.length(), pdf.length);
        System.arraycopy(tail.getBytes(StandardCharsets.US_ASCII), 0, body, head.length() + pdf.length, tail.length());
        JsonNode saved = api.send(caller.on("http://localhost:" + port, "/api/claims/" + claimId + "/attachments")
                .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                .POST(HttpRequest.BodyPublishers.ofByteArray(body)), 201);
        return saved.get(0).get("id").asLong();
    }
}
