package ma.emsi.reclamations.stats.service;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.get;
import static com.github.tomakehurst.wiremock.client.WireMock.getRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlPathEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static ma.emsi.reclamations.stats.TestEvents.statusChanged;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.github.tomakehurst.wiremock.WireMockServer;
import java.time.Instant;
import ma.emsi.reclamations.stats.domain.ClaimStats;
import ma.emsi.reclamations.stats.domain.ClaimStatsRepository;
import ma.emsi.reclamations.stats.domain.ClaimStatus;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/**
 * Resynchronisation depuis un claim-service FACTICE (WireMock, découvert comme une instance
 * « claim-service » par le load-balancer) : pagination, identité de l'admin relayée, création
 * des réclamations manquantes, correction d'un événement perdu, idempotence, un événement plus
 * récent n'est pas écrasé, claim-service arrêté → 502. Réclamations 5 000+ (année 2033).
 */
@SpringBootTest
@AutoConfigureMockMvc
class ResyncIntegrationTest {

    private static final WireMockServer claimService = new WireMockServer(wireMockConfig().dynamicPort());

    static {
        claimService.start();
    }

    @DynamicPropertySource
    static void discovery(DynamicPropertyRegistry registry) {
        registry.add("spring.cloud.discovery.client.simple.instances.claim-service[0].uri",
                () -> "http://localhost:" + claimService.port());
    }

    @AfterAll
    static void stop() {
        claimService.stop();
    }

    @Autowired
    private MockMvc mvc;
    @Autowired
    private ClaimStatsRepository stats;
    @Autowired
    private StatsIngestionService ingestion;

    private static final String SNAP_5001 = """
            {"claimId":5001,"status":"RESOLVED","categoryId":1,"categoryName":"Facturation","serviceId":1,\
            "serviceName":"Facturation","agentId":9101,"agentName":"Agent Resync","createdAt":"2033-01-10T08:00:00Z",\
            "inProgressAt":"2033-01-10T09:00:00Z","resolvedAt":"2033-01-10T12:00:00Z","closedAt":null,"rejectedAt":null,\
            "statusChangedAt":"2033-01-10T12:00:00Z","updatedAt":"2033-01-10T12:00:00Z"}""";
    private static final String SNAP_5002 = """
            {"claimId":5002,"status":"NEW","categoryId":null,"categoryName":null,"serviceId":null,"serviceName":null,\
            "agentId":null,"agentName":null,"createdAt":"2033-01-11T08:00:00Z","inProgressAt":null,"resolvedAt":null,\
            "closedAt":null,"rejectedAt":null,"statusChangedAt":"2033-01-11T08:00:00Z","updatedAt":"2033-01-11T08:00:00Z"}""";
    private static final String SNAP_5003 = """
            {"claimId":5003,"status":"ASSIGNED","categoryId":2,"categoryName":"Livraison","serviceId":3,\
            "serviceName":"Livraison","agentId":9102,"agentName":"Agent Ancien","createdAt":"2033-01-12T08:00:00Z",\
            "inProgressAt":null,"resolvedAt":null,"closedAt":null,"rejectedAt":null,\
            "statusChangedAt":"2033-01-12T09:00:00Z","updatedAt":"2033-01-12T09:00:00Z"}""";

    @BeforeEach
    void stubTwoPages() {
        claimService.resetAll();
        // page-size 2 (application.yml de test) : 3 réclamations → 2 pages.
        claimService.stubFor(get(urlPathEqualTo("/api/claims/admin/stats-snapshot")).withQueryParam("page", equalTo("0"))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(
                        "{\"content\":[" + SNAP_5001 + "," + SNAP_5002 + "],\"page\":0,\"size\":2,\"totalElements\":3,"
                                + "\"totalPages\":2,\"readAt\":\"2033-02-01T00:00:00Z\"}")));
        claimService.stubFor(get(urlPathEqualTo("/api/claims/admin/stats-snapshot")).withQueryParam("page", equalTo("1"))
                .willReturn(aResponse().withHeader("Content-Type", "application/json").withBody(
                        "{\"content\":[" + SNAP_5003 + "],\"page\":1,\"size\":2,\"totalElements\":3,"
                                + "\"totalPages\":2,\"readAt\":\"2033-02-01T00:00:01Z\"}")));
    }

    private String resyncAsAdmin(int expectedStatus) throws Exception {
        return mvc.perform(post("/api/stats/admin/resync").header("X-User-Id", "1").header("X-User-Email", "admin@test.local")
                        .header("X-User-Role", "ADMIN"))
                .andExpect(status().is(expectedStatus))
                .andReturn().getResponse().getContentAsString();
    }

    @Test
    void resyncFillsCorrectsAndIsIdempotent() throws Exception {
        // 5001 connue mais en retard : un événement « résolue » a été perdu (broker arrêté).
        Instant created = Instant.parse("2033-01-10T08:00:00Z");
        ingestion.handle(statusChanged(5001, Instant.parse("2033-01-10T09:00:00Z"), created, "ASSIGNED", "IN_PROGRESS")
                .classified(1, "Facturation", 1, "Facturation").agent(9101, "Agent Resync").build());
        // 5003 : un événement PLUS RÉCENT que l'instantané (réaffectation à 9103) ne doit pas être écrasé.
        ingestion.handle(statusChanged(5003, Instant.parse("2033-01-12T10:00:00Z"), Instant.parse("2033-01-12T08:00:00Z"),
                "ASSIGNED", "IN_PROGRESS").classified(2, "Livraison", 3, "Livraison").agent(9103, "Agent Nouveau").build());

        mvc.perform(post("/api/stats/admin/resync").header("X-User-Id", "1").header("X-User-Email", "admin@test.local")
                        .header("X-User-Role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.claims").value(3))
                .andExpect(jsonPath("$.created").value(1))   // 5002
                .andExpect(jsonPath("$.updated").value(1))   // 5001 (corrigée)
                .andExpect(jsonPath("$.unchanged").value(1)) // 5003 : instantané plus ancien que l'événement
                .andExpect(jsonPath("$.pages").value(2));

        ClaimStats corrected = stats.findById(5001L).orElseThrow();
        assertThat(corrected.getStatus()).isEqualTo(ClaimStatus.RESOLVED);
        assertThat(corrected.getResolvedAt()).isEqualTo(Instant.parse("2033-01-10T12:00:00Z"));
        assertThat(corrected.getSource()).isEqualTo(ClaimStats.Source.RESYNC);
        ClaimStats added = stats.findById(5002L).orElseThrow();
        assertThat(added.getStatus()).isEqualTo(ClaimStatus.NEW);
        assertThat(added.getCreatedAt()).isEqualTo(Instant.parse("2033-01-11T08:00:00Z"));
        ClaimStats newer = stats.findById(5003L).orElseThrow();
        assertThat(newer.getStatus()).as("événement plus récent conservé").isEqualTo(ClaimStatus.IN_PROGRESS);
        assertThat(newer.getAgentId()).isEqualTo(9103L);

        // Identité de l'admin relayée à claim-service, sur chaque page.
        claimService.verify(2, getRequestedFor(urlPathEqualTo("/api/claims/admin/stats-snapshot"))
                .withHeader("X-User-Id", equalTo("1"))
                .withHeader("X-User-Role", equalTo("ADMIN"))
                .withQueryParam("size", equalTo("2")));

        // Relancée : rien ne change.
        mvc.perform(post("/api/stats/admin/resync").header("X-User-Id", "1").header("X-User-Role", "ADMIN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(0))
                .andExpect(jsonPath("$.updated").value(0))
                .andExpect(jsonPath("$.unchanged").value(3));
    }

    @Test
    void claimServiceDownOrRefusingGives502() throws Exception {
        claimService.resetAll();
        claimService.stubFor(get(urlPathEqualTo("/api/claims/admin/stats-snapshot"))
                .willReturn(aResponse().withStatus(403).withHeader("Content-Type", "application/json")
                        .withBody("{\"status\":403,\"message\":\"Réservé aux administrateurs\"}")));
        assertThat(resyncAsAdmin(502)).contains("claim-service a refusé la lecture (HTTP 403)");

        claimService.resetAll();
        claimService.stubFor(get(urlPathEqualTo("/api/claims/admin/stats-snapshot"))
                .willReturn(aResponse().withFault(com.github.tomakehurst.wiremock.http.Fault.CONNECTION_RESET_BY_PEER)));
        assertThat(resyncAsAdmin(502)).contains("claim-service indisponible");
    }
}
