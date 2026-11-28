package ma.emsi.reclamations.gateway;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.any;
import static com.github.tomakehurst.wiremock.client.WireMock.anyRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.anyUrl;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathMatching;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;

import com.github.tomakehurst.wiremock.WireMockServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.http.HttpHeaders;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.reactive.server.WebTestClient;

/**
 * Route /api/stats/** → stats-service (WireMock factice, étape 9a) : réservée aux ADMIN (règle de
 * rôle du config-repo) ; un agent ou un client reçoit 403 sans que la requête parte.
 */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT) // config : src/test/resources/application.yml
class StatsRouteTests {

    private static final WireMockServer statsService = new WireMockServer(wireMockConfig().dynamicPort());

    static {
        statsService.start();
    }

    @DynamicPropertySource
    static void discoveryInstances(DynamicPropertyRegistry registry) {
        registry.add("spring.cloud.discovery.client.simple.instances.stats-service[0].uri",
                () -> "http://localhost:" + statsService.port());
    }

    @AfterAll
    static void stopWireMock() {
        statsService.stop();
    }

    @Autowired
    private WebTestClient webClient;

    @BeforeEach
    void stub() {
        statsService.resetAll();
        statsService.stubFor(any(urlPathMatching("/api/stats.*"))
                .willReturn(aResponse().withStatus(200).withHeader("Content-Type", "application/json")
                        .withBody("{\"total\":4}")));
    }

    @Test
    void adminIsForwardedWithIdentityHeaders() {
        webClient.get().uri("/api/stats/overview?from=2026-11-01&to=2026-11-30")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + TestTokens.valid(1, "admin@test.local", "ADMIN"))
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.total").isEqualTo(4);

        statsService.verify(getRequestedFor(urlEqualTo("/api/stats/overview?from=2026-11-01&to=2026-11-30"))
                .withHeader("X-User-Id", equalTo("1"))
                .withHeader("X-User-Role", equalTo("ADMIN")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"AGENT", "CLIENT"})
    void agentOrClient_gets403AndIsNotForwarded(String role) {
        webClient.get().uri("/api/stats/overview")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + TestTokens.valid(5, "user@test.local", role))
                .exchange()
                .expectStatus().isForbidden()
                .expectBody().jsonPath("$.message").isEqualTo("Accès refusé : droits insuffisants");
        webClient.post().uri("/api/stats/admin/resync")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + TestTokens.valid(5, "user@test.local", role))
                .exchange()
                .expectStatus().isForbidden();

        statsService.verify(0, anyRequestedFor(anyUrl()));
    }

    @Test
    void withoutToken_gives401() {
        webClient.get().uri("/api/stats/export.csv").exchange().expectStatus().isUnauthorized();
        statsService.verify(0, anyRequestedFor(anyUrl()));
    }
}
