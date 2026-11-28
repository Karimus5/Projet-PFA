package ma.emsi.reclamations.gateway;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.anyRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.anyUrl;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.matching;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static org.assertj.core.api.Assertions.assertThat;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.verification.LoggedRequest;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.cloud.gateway.route.Route;
import org.springframework.cloud.gateway.route.RouteLocator;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;
import reactor.core.publisher.Flux;

/**
 * Route du flux SSE GET /api/claims/{id}/stream (étape R) vers un claim-service factice
 * (WireMock) : relais progressif sans mise en mémoire tampon, aucun délai de réponse, jeton
 * exigé (401 propre si absent ou expiré), X-Token-Expires-At = expiration du jeton (valeur du
 * client remplacée).
 */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT) // config : src/test/resources/application.yml
class ClaimStreamRouteTests {

    private static final WireMockServer claimService = new WireMockServer(wireMockConfig().dynamicPort());
    private static final String STREAM_BODY = "event:ready\ndata:{\"claimId\":42}\n\n"
            + ":ping\n\n"
            + "event:comment-added\ndata:{\"type\":\"comment-added\",\"claimId\":42,\"itemId\":7}\n\n";

    static {
        claimService.start();
    }

    @DynamicPropertySource
    static void discoveryInstances(DynamicPropertyRegistry registry) {
        registry.add("spring.cloud.discovery.client.simple.instances.claim-service[0].uri",
                () -> "http://localhost:" + claimService.port());
    }

    @AfterAll
    static void stopWireMock() {
        claimService.stop();
    }

    @Autowired
    private WebTestClient webClient;

    @Autowired
    private RouteLocator routes;

    @BeforeEach
    void stubStream() {
        claimService.resetAll();
        // Corps envoyé en 3 morceaux étalés sur 3 s, comme un vrai flux.
        claimService.stubFor(get(urlEqualTo("/api/claims/42/stream"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "text/event-stream")
                        .withHeader("Cache-Control", "no-store")
                        .withBody(STREAM_BODY)
                        .withChunkedDribbleDelay(3, 3000)));
    }

    private WebTestClient longClient() {
        return webClient.mutate().responseTimeout(Duration.ofSeconds(15)).build();
    }

    @Test
    void streamIsRelayedProgressivelyWithoutBuffering() {
        String token = TestTokens.valid(42, "client@test.local", "CLIENT");
        long start = System.nanoTime();

        Flux<String> body = longClient().get().uri("/api/claims/42/stream")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .accept(MediaType.TEXT_EVENT_STREAM)
                .exchange()
                .expectStatus().isOk()
                .expectHeader().contentTypeCompatibleWith(MediaType.TEXT_EVENT_STREAM)
                .returnResult(byte[].class)
                .getResponseBody()
                .map(String::new);

        long[] firstChunkAt = new long[1];
        StringBuilder received = new StringBuilder();
        body.doOnNext(chunk -> {
            if (firstChunkAt[0] == 0) {
                firstChunkAt[0] = System.nanoTime();
            }
            received.append(chunk);
        }).blockLast(Duration.ofSeconds(15));

        Duration firstAfter = Duration.ofNanos(firstChunkAt[0] - start);
        Duration total = Duration.ofNanos(System.nanoTime() - start);
        // Le premier morceau arrive bien avant la fin du flux : rien n'est mis en mémoire tampon.
        assertThat(firstAfter).isLessThan(Duration.ofMillis(1800));
        assertThat(total).isGreaterThanOrEqualTo(Duration.ofMillis(2500));
        assertThat(received.toString()).isEqualTo(STREAM_BODY);
    }

    @Test
    void tokenExpiryIsForwardedAndSpoofedValueReplaced() {
        String token = TestTokens.valid(42, "client@test.local", "CLIENT");

        longClient().get().uri("/api/claims/42/stream")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .header("X-Token-Expires-At", "99999999999")
                .exchange()
                .expectStatus().isOk()
                .returnResult(byte[].class).getResponseBody().blockLast(Duration.ofSeconds(15));

        List<LoggedRequest> requests = claimService.findAll(getRequestedFor(urlEqualTo("/api/claims/42/stream"))
                .withHeader("X-User-Id", equalTo("42"))
                .withHeader("X-Token-Expires-At", matching("\\d+")));
        assertThat(requests).hasSize(1);
        long expiresAt = Long.parseLong(requests.get(0).getHeader("X-Token-Expires-At"));
        // TestTokens.valid : expiration à +15 min.
        assertThat(expiresAt).isBetween(Instant.now().plusSeconds(13 * 60).getEpochSecond(),
                Instant.now().plusSeconds(16 * 60).getEpochSecond());
    }

    @Test
    void withoutTokenOrWithExpiredToken_gives401AndIsNotForwarded() {
        webClient.get().uri("/api/claims/42/stream")
                .accept(MediaType.TEXT_EVENT_STREAM)
                .exchange()
                .expectStatus().isUnauthorized()
                .expectHeader().valueEquals(HttpHeaders.WWW_AUTHENTICATE, "Bearer")
                .expectBody().jsonPath("$.message").isEqualTo("Authentification requise");

        webClient.get().uri("/api/claims/42/stream")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + TestTokens.expired(42, "client@test.local", "CLIENT"))
                .accept(MediaType.TEXT_EVENT_STREAM)
                .exchange()
                .expectStatus().isUnauthorized()
                .expectBody().jsonPath("$.message").isEqualTo("Jeton invalide ou expiré");

        claimService.verify(0, anyRequestedFor(anyUrl()));
    }

    @Test
    void streamRouteHasNoResponseTimeoutAndComesBeforeTheGeneralClaimRoute() {
        List<Route> all = routes.getRoutes().collectList().block(Duration.ofSeconds(5));
        assertThat(all).isNotNull();
        List<String> ids = all.stream().map(Route::getId).toList();
        assertThat(ids.indexOf("claim-stream")).isGreaterThanOrEqualTo(0).isLessThan(ids.indexOf("claim-service"));
        Route stream = all.get(ids.indexOf("claim-stream"));
        assertThat(((Number) stream.getMetadata().get("response-timeout")).longValue()).isEqualTo(-1L);
    }
}
