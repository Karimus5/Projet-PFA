package ma.emsi.reclamations.gateway;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.any;
import static com.github.tomakehurst.wiremock.client.WireMock.anyRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.anyUrl;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.patchRequestedFor;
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
 * Route /api/notifications/** → notification-service (WireMock factice) : jeton exigé, les trois
 * rôles acceptés, chemin transmis tel quel avec l'identité issue du jeton.
 */
@SpringBootTest(webEnvironment = WebEnvironment.RANDOM_PORT) // config : src/test/resources/application.yml
class NotificationRouteTests {

    private static final WireMockServer notificationService = new WireMockServer(wireMockConfig().dynamicPort());

    static {
        notificationService.start();
    }

    @DynamicPropertySource
    static void discoveryInstances(DynamicPropertyRegistry registry) {
        registry.add("spring.cloud.discovery.client.simple.instances.notification-service[0].uri",
                () -> "http://localhost:" + notificationService.port());
    }

    @AfterAll
    static void stopWireMock() {
        notificationService.stop();
    }

    @Autowired
    private WebTestClient webClient;

    @BeforeEach
    void stubNotificationService() {
        notificationService.resetAll();
        notificationService.stubFor(any(urlPathMatching("/api/notifications.*"))
                .willReturn(aResponse()
                        .withStatus(200)
                        .withHeader("Content-Type", "application/json")
                        .withBody("{\"count\":3}")));
    }

    @Test
    void withoutToken_gives401AndIsNotForwarded() {
        webClient.get().uri("/api/notifications/unread-count")
                .exchange()
                .expectStatus().isUnauthorized()
                .expectBody().jsonPath("$.message").isEqualTo("Authentification requise");

        notificationService.verify(0, anyRequestedFor(anyUrl()));
    }

    @ParameterizedTest
    @ValueSource(strings = {"CLIENT", "AGENT", "ADMIN"})
    void everyRole_isForwardedWithIdentityHeaders(String role) {
        String token = TestTokens.valid(42, "user@test.local", role);

        webClient.get().uri("/api/notifications/unread-count")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .exchange()
                .expectStatus().isOk()
                .expectBody().jsonPath("$.count").isEqualTo(3);

        notificationService.verify(getRequestedFor(urlEqualTo("/api/notifications/unread-count"))
                .withHeader("X-User-Id", equalTo("42"))
                .withHeader("X-User-Role", equalTo(role)));
    }

    @Test
    void pathIsForwardedAsIs_andSpoofedIdentityIsReplaced() {
        String token = TestTokens.valid(42, "client@test.local", "CLIENT");

        webClient.patch().uri("/api/notifications/7/read")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token)
                .header("X-User-Id", "1")
                .header("X-User-Role", "ADMIN")
                .exchange()
                .expectStatus().isOk();

        notificationService.verify(patchRequestedFor(urlEqualTo("/api/notifications/7/read"))
                .withHeader("X-User-Id", equalTo("42"))
                .withHeader("X-User-Role", equalTo("CLIENT")));
    }
}
