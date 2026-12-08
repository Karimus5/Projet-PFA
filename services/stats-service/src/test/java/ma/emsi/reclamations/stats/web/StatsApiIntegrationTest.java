package ma.emsi.reclamations.stats.web;

import static ma.emsi.reclamations.stats.TestEvents.assigned;
import static ma.emsi.reclamations.stats.TestEvents.created;
import static ma.emsi.reclamations.stats.TestEvents.statusChanged;
import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import ma.emsi.reclamations.stats.service.StatsIngestionService;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * API /api/stats : calculs (délais moyens, taux, réaffectation), filtres de période, évolution,
 * droits, export CSV. Données dans une période dédiée (mai 2032), réclamations 3 000+, agents
 * 9 001 / 9 002 : indépendant des autres classes de test (H2 partagée).
 *
 * <p>Jeu de données (créations le 10 mai 2032 à 10:00 UTC sauf mention) :
 * <ul>
 *   <li>A : Facturation, agent 9001, en cours +2 h, résolue +10 h ;</li>
 *   <li>B : Facturation, agent 9001, en cours +4 h, résolue +6 h, clôturée +8 h ;</li>
 *   <li>C : Livraison, affectée à 9001 puis RÉAFFECTÉE à 9002, en cours +1 h (ouverte) ;</li>
 *   <li>D : nouvelle, non classée (12 mai) ; E : rejetée (12 mai) ;</li>
 *   <li>F : résolue, créée le 20 juin (hors de la période de mai).</li>
 * </ul>
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class StatsApiIntegrationTest {

    private static final Instant MAY10 = Instant.parse("2032-05-10T10:00:00Z");
    private static final Instant MAY12 = Instant.parse("2032-05-12T10:00:00Z");
    private static final Instant JUNE20 = Instant.parse("2032-06-20T10:00:00Z");
    private static final String FROM = "2032-05-10";
    private static final String TO = "2032-05-12";

    @Autowired
    private MockMvc mvc;
    @Autowired
    private StatsIngestionService ingestion;

    private static Instant h(Instant base, int hours) {
        return base.plusSeconds(hours * 3600L);
    }

    @BeforeAll
    void loadEvents() {
        // A
        ingestion.handle(created(3001, MAY10).build());
        ingestion.handle(statusChanged(3001, h(MAY10, 1), MAY10, "CLASSIFIED", "ASSIGNED")
                .classified(1, "Facturation", 1, "Facturation").agent(9001, "Agent Alpha").build());
        ingestion.handle(statusChanged(3001, h(MAY10, 2), MAY10, "ASSIGNED", "IN_PROGRESS")
                .classified(1, "Facturation", 1, "Facturation").agent(9001, "Agent Alpha").build());
        ingestion.handle(statusChanged(3001, h(MAY10, 10), MAY10, "IN_PROGRESS", "RESOLVED")
                .classified(1, "Facturation", 1, "Facturation").agent(9001, "Agent Alpha").build());
        // B
        ingestion.handle(created(3002, MAY10).build());
        ingestion.handle(statusChanged(3002, h(MAY10, 4), MAY10, "ASSIGNED", "IN_PROGRESS")
                .classified(1, "Facturation", 1, "Facturation").agent(9001, "Agent Alpha").build());
        ingestion.handle(statusChanged(3002, h(MAY10, 6), MAY10, "IN_PROGRESS", "RESOLVED")
                .classified(1, "Facturation", 1, "Facturation").agent(9001, "Agent Alpha").build());
        ingestion.handle(statusChanged(3002, h(MAY10, 8), MAY10, "RESOLVED", "CLOSED")
                .classified(1, "Facturation", 1, "Facturation").agent(9001, "Agent Alpha").build());
        // C : réaffectée de 9001 à 9002, en cours
        ingestion.handle(created(3003, MAY10).build());
        ingestion.handle(assigned(3003, h(MAY10, 0).plusSeconds(600), MAY10, "ASSIGNED")
                .classified(2, "Livraison", 3, "Livraison").agent(9001, "Agent Alpha").build());
        ingestion.handle(statusChanged(3003, h(MAY10, 1), MAY10, "ASSIGNED", "IN_PROGRESS")
                .classified(2, "Livraison", 3, "Livraison").agent(9001, "Agent Alpha").build());
        ingestion.handle(assigned(3003, h(MAY10, 3), MAY10, "IN_PROGRESS")
                .classified(2, "Livraison", 3, "Livraison").agent(9002, "Agent Beta").build());
        // D, E
        ingestion.handle(created(3004, MAY12).build());
        ingestion.handle(created(3005, MAY12).build());
        ingestion.handle(statusChanged(3005, h(MAY12, 1), MAY12, "NEW", "REJECTED").build());
        // F (juin)
        ingestion.handle(created(3006, JUNE20).build());
        ingestion.handle(statusChanged(3006, h(JUNE20, 5), JUNE20, "IN_PROGRESS", "RESOLVED")
                .classified(1, "Facturation", 1, "Facturation").agent(9001, "Agent Alpha").build());
    }

    private MockHttpServletRequestBuilder admin(MockHttpServletRequestBuilder request) {
        return request.header("X-User-Id", "1").header("X-User-Role", "ADMIN");
    }

    @Test
    void overviewComputesCountsDelaysAndRate() throws Exception {
        mvc.perform(admin(get("/api/stats/overview").param("from", FROM).param("to", TO)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.from").value(FROM))
                .andExpect(jsonPath("$.to").value(TO))
                .andExpect(jsonPath("$.total").value(5))
                .andExpect(jsonPath("$.open").value(2))      // C (en cours) + D (nouvelle)
                .andExpect(jsonPath("$.resolved").value(1))  // A
                .andExpect(jsonPath("$.closed").value(1))    // B
                .andExpect(jsonPath("$.rejected").value(1))  // E
                // Prise en charge : A 2 h, B 4 h, C 1 h → 2,33 h ; résolution : A 10 h, B 6 h → 8 h.
                .andExpect(jsonPath("$.averageTakeChargeHours").value(2.3))
                .andExpect(jsonPath("$.takeChargeSample").value(3))
                .andExpect(jsonPath("$.averageResolutionHours").value(8.0))
                .andExpect(jsonPath("$.resolutionSample").value(2))
                .andExpect(jsonPath("$.resolutionRate").value(0.4)); // (1 + 1) / 5
    }

    @Test
    void periodBoundsAreInclusiveAndFilterOnCreationDate() throws Exception {
        mvc.perform(admin(get("/api/stats/overview").param("from", "2032-05-12").param("to", "2032-05-12")))
                .andExpect(jsonPath("$.total").value(2));
        mvc.perform(admin(get("/api/stats/overview").param("from", "2032-05-01").param("to", "2032-06-30")))
                .andExpect(jsonPath("$.total").value(6))
                .andExpect(jsonPath("$.resolved").value(2));
        mvc.perform(admin(get("/api/stats/overview").param("from", "2032-06-01")))
                .andExpect(jsonPath("$.to").value(nullValue()));
    }

    @Test
    void emptyPeriodGivesZerosAndNoDivisionByZero() throws Exception {
        mvc.perform(admin(get("/api/stats/overview").param("from", "2040-01-01").param("to", "2040-01-31")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(0))
                .andExpect(jsonPath("$.averageTakeChargeHours").value(nullValue()))
                .andExpect(jsonPath("$.averageResolutionHours").value(nullValue()))
                .andExpect(jsonPath("$.resolutionRate").value(nullValue()));
        mvc.perform(admin(get("/api/stats/breakdown").param("from", "2040-01-01").param("to", "2040-01-31")))
                .andExpect(jsonPath("$.byStatus.length()").value(7))
                .andExpect(jsonPath("$.byStatus[0].count").value(0))
                .andExpect(jsonPath("$.byCategory.length()").value(0));
        mvc.perform(admin(get("/api/stats/agents").param("from", "2040-01-01").param("to", "2040-01-31")))
                .andExpect(status().isOk());
    }

    @Test
    void breakdownByStatusCategoryAndService() throws Exception {
        mvc.perform(admin(get("/api/stats/breakdown").param("from", FROM).param("to", TO)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.byStatus[?(@.status=='NEW')].count").value(1))
                .andExpect(jsonPath("$.byStatus[?(@.status=='IN_PROGRESS')].count").value(1))
                .andExpect(jsonPath("$.byStatus[?(@.status=='RESOLVED')].count").value(1))
                .andExpect(jsonPath("$.byStatus[?(@.status=='CLOSED')].count").value(1))
                .andExpect(jsonPath("$.byStatus[?(@.status=='REJECTED')].count").value(1))
                .andExpect(jsonPath("$.byCategory[0].name").value("Facturation"))
                .andExpect(jsonPath("$.byCategory[0].count").value(2))
                .andExpect(jsonPath("$.byCategory[1].name").value("Livraison"))
                .andExpect(jsonPath("$.byCategory[1].count").value(1))
                .andExpect(jsonPath("$.byCategory[2].id").value(nullValue()))
                .andExpect(jsonPath("$.byCategory[2].name").value("Non classée"))
                .andExpect(jsonPath("$.byCategory[2].count").value(2))
                .andExpect(jsonPath("$.byService[0].name").value("Facturation"))
                .andExpect(jsonPath("$.byService[2].name").value("Non attribué"));
    }

    @Test
    void agentsCountReassignedClaimsForTheCurrentAgent() throws Exception {
        mvc.perform(admin(get("/api/stats/agents").param("from", FROM).param("to", TO)))
                .andExpect(status().isOk())
                // La liste contient aussi les agents ayant une charge en cours (toutes périodes) :
                // on regarde 9001 et 9002. 9002 avant 9001 : il a une réclamation ouverte.
                .andExpect(jsonPath("$.agents[?(@.agentId==9002)].agentName").value("Agent Beta"))
                .andExpect(jsonPath("$.agents[?(@.agentId==9002)].assigned").value(1))
                .andExpect(jsonPath("$.agents[?(@.agentId==9002)].byStatus.IN_PROGRESS").value(1))
                .andExpect(jsonPath("$.agents[?(@.agentId==9002)].openNow").value(1))
                .andExpect(jsonPath("$.agents[?(@.agentId==9001)].assigned").value(2)) // A et B ; C (réaffectée) compte pour 9002
                .andExpect(jsonPath("$.agents[?(@.agentId==9001)].byStatus.RESOLVED").value(1))
                .andExpect(jsonPath("$.agents[?(@.agentId==9001)].byStatus.CLOSED").value(1))
                .andExpect(jsonPath("$.agents[?(@.agentId==9001)].openNow").value(0))
                .andExpect(jsonPath("$.agents[?(@.agentId==9001)].averageResolutionHours").value(8.0));
    }

    @Test
    void timelineByDayAndByWeek() throws Exception {
        mvc.perform(admin(get("/api/stats/timeline").param("from", FROM).param("to", TO)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.granularity").value("day"))
                .andExpect(jsonPath("$.points.length()").value(3))
                .andExpect(jsonPath("$.points[0].start").value("2032-05-10"))
                .andExpect(jsonPath("$.points[0].created").value(3))
                .andExpect(jsonPath("$.points[0].resolved").value(2)) // A et B le 10 mai
                .andExpect(jsonPath("$.points[1].created").value(0))
                .andExpect(jsonPath("$.points[2].created").value(2));

        LocalDate monday = LocalDate.parse(FROM).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        mvc.perform(admin(get("/api/stats/timeline").param("from", FROM).param("to", TO).param("granularity", "week")))
                .andExpect(jsonPath("$.granularity").value("week"))
                .andExpect(jsonPath("$.points[0].start").value(monday.toString()));
    }

    @Test
    void invalidParametersGive400() throws Exception {
        mvc.perform(admin(get("/api/stats/overview").param("from", "2032-13-01")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Date « from » invalide : format attendu AAAA-MM-JJ"));
        mvc.perform(admin(get("/api/stats/overview").param("from", "2032-05-12").param("to", "2032-05-10")))
                .andExpect(status().isBadRequest());
        mvc.perform(admin(get("/api/stats/overview").param("to", "1999-01-01")))
                .andExpect(status().isBadRequest());
        mvc.perform(admin(get("/api/stats/timeline").param("granularity", "month")))
                .andExpect(status().isBadRequest());
        mvc.perform(admin(get("/api/stats/timeline").param("from", "2030-01-01").param("to", "2032-01-01")))
                .andExpect(status().isBadRequest());
        mvc.perform(admin(get("/api/stats/timeline").param("from", "2030-01-01").param("to", "2032-01-01")
                        .param("granularity", "week")))
                .andExpect(status().isOk());
    }

    @Test
    void onlyAdminsGetStatistics() throws Exception {
        for (String path : new String[] {"/api/stats/overview", "/api/stats/breakdown", "/api/stats/timeline",
                "/api/stats/agents", "/api/stats/export.csv"}) {
            for (String role : new String[] {"AGENT", "CLIENT"}) {
                mvc.perform(get(path).header("X-User-Id", "7").header("X-User-Role", role))
                        .andExpect(status().isForbidden())
                        .andExpect(jsonPath("$.message").value("Accès refusé : statistiques réservées aux administrateurs"));
            }
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
        }
        mvc.perform(post("/api/stats/admin/resync").header("X-User-Id", "7").header("X-User-Role", "AGENT"))
                .andExpect(status().isForbidden());
    }

    @Test
    void csvExportHasNoPersonalDataAndIsProtectedAgainstFormulas() throws Exception {
        // Catégorie au nom piégé (formule de tableur).
        ingestion.handle(created(3010, Instant.parse("2032-07-01T10:00:00Z"))
                .classified(66, "=HYPERLINK(\"http://x\")", 67, "+cmd").agent(9003, "Agent Gamma").build());
        byte[] body = mvc.perform(admin(get("/api/stats/export.csv").param("from", "2032-07-01").param("to", "2032-07-01")))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "text/csv;charset=UTF-8"))
                .andExpect(header().string("Content-Disposition", org.hamcrest.Matchers.startsWith("attachment; filename=\"statistiques-")))
                .andReturn().getResponse().getContentAsByteArray();
        String csv = new String(body, StandardCharsets.UTF_8);

        assertThat(csv).startsWith("\"section\",\"element\",\"indicateur\",\"valeur\"\r\n");
        assertThat(csv).contains("\"vue_ensemble\",\"\",\"total\",\"1\"");
        assertThat(csv).contains("\"categorie\",\"'=HYPERLINK(\"\"http://x\"\")\",\"reclamations\",\"1\"");
        assertThat(csv).contains("\"service\",\"'+cmd\",\"reclamations\",\"1\"");
        assertThat(csv).contains("\"agent\",\"Agent n° 9003\",\"ouvertes_actuellement\",\"0\"");
        assertThat(csv).doesNotContain("Agent Gamma").doesNotContain("@");
    }

    @Test
    void csvForTheMayPeriodMatchesTheJson() throws Exception {
        String csv = mvc.perform(admin(get("/api/stats/export.csv").param("from", FROM).param("to", TO)))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(csv).contains("\"periode\",\"\",\"du\",\"2032-05-10\"")
                .contains("\"vue_ensemble\",\"\",\"taux_resolution\",\"0.4\"")
                .contains("\"vue_ensemble\",\"\",\"delai_moyen_resolution_heures\",\"8.0\"")
                .contains("\"statut\",\"REJECTED\",\"reclamations\",\"1\"")
                .contains("\"agent\",\"Agent n° 9002\",\"statut_IN_PROGRESS\",\"1\"")
                .doesNotContain("Agent Alpha").doesNotContain("Agent Beta");
    }
}
