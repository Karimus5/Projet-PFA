package ma.emsi.reclamations.claim.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import ma.emsi.reclamations.claim.security.UserRole;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * Instantané pour la resynchronisation de stats-service (étape 9a) : réservé à l'admin, dates
 * des étapes tirées de l'historique (première prise en charge, DERNIÈRE résolution après une
 * réouverture), aucune donnée personnelle. Ids 76 000+.
 */
@SpringBootTest
@AutoConfigureMockMvc
class StatsSnapshotIntegrationTest {

    private static final AtomicLong IDS = new AtomicLong(76_000);

    @Autowired
    private MockMvc mvc;

    @Autowired
    private ObjectMapper json;

    private record Caller(long id, UserRole role) {
    }

    private static Caller caller(UserRole role) {
        return new Caller(IDS.incrementAndGet(), role);
    }

    private MockHttpServletRequestBuilder as(Caller caller, MockHttpServletRequestBuilder request) {
        return request.header("X-User-Id", caller.id()).header("X-User-Email", "u" + caller.id() + "@test.local")
                .header("X-User-Role", caller.role().name());
    }

    private JsonNode call(Caller caller, MockHttpServletRequestBuilder request, Object body, int expected) throws Exception {
        if (body != null) {
            request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
        }
        String text = mvc.perform(as(caller, request)).andExpect(status().is(expected))
                .andReturn().getResponse().getContentAsString();
        return text.isBlank() ? null : json.readTree(text);
    }

    private long idByName(Caller admin, String path, String name) throws Exception {
        for (JsonNode item : call(admin, get(path), null, 200)) {
            if (name.equals(item.get("name").asText())) {
                return item.get("id").asLong();
            }
        }
        throw new AssertionError(name);
    }

    private JsonNode findInSnapshot(Caller admin, long claimId) throws Exception {
        int page = 0;
        while (true) {
            JsonNode result = call(admin, get("/api/claims/admin/stats-snapshot").param("page", String.valueOf(page))
                    .param("size", "500"), null, 200);
            for (JsonNode item : result.get("content")) {
                if (item.get("claimId").asLong() == claimId) {
                    return item;
                }
            }
            if (++page >= result.get("totalPages").asInt()) {
                throw new AssertionError("Réclamation absente de l'instantané : " + claimId);
            }
        }
    }

    @Test
    void snapshotGivesCurrentStateAndMilestonesFromHistory() throws Exception {
        Caller admin = caller(UserRole.ADMIN);
        Caller client = caller(UserRole.CLIENT);
        Caller agent = caller(UserRole.AGENT);
        long serviceId = idByName(admin, "/api/claims/services", "Facturation");
        long categoryId = idByName(admin, "/api/claims/categories", "Facturation");
        call(admin, post("/api/claims/admin/services/" + serviceId + "/agents"),
                Map.of("agentId", agent.id(), "agentName", "Agent Stats"), 201);

        long id = call(client, post("/api/claims"), Map.of("title", "Titre privé", "description", "Description privée"), 201)
                .get("id").asLong();
        call(admin, put("/api/claims/" + id + "/classification"), Map.of("categoryId", categoryId, "serviceId", serviceId), 200);
        call(admin, put("/api/claims/" + id + "/assignment"), Map.of("serviceId", serviceId, "agentId", agent.id()), 200);
        call(agent, patch("/api/claims/" + id + "/status"), Map.of("status", "IN_PROGRESS"), 200);
        call(agent, patch("/api/claims/" + id + "/status"), Map.of("status", "RESOLVED"), 200);
        Instant firstResolution = Instant.now();
        call(client, patch("/api/claims/" + id + "/status"), Map.of("status", "IN_PROGRESS"), 200); // réouverture
        Thread.sleep(5);
        call(agent, patch("/api/claims/" + id + "/status"), Map.of("status", "RESOLVED"), 200);

        JsonNode snapshot = findInSnapshot(admin, id);
        assertThat(snapshot.get("status").asText()).isEqualTo("RESOLVED");
        assertThat(snapshot.get("categoryName").asText()).isEqualTo("Facturation");
        assertThat(snapshot.get("serviceId").asLong()).isEqualTo(serviceId);
        assertThat(snapshot.get("agentId").asLong()).isEqualTo(agent.id());
        assertThat(snapshot.get("agentName").asText()).isEqualTo("Agent Stats");
        Instant createdAt = Instant.parse(snapshot.get("createdAt").asText());
        Instant inProgressAt = Instant.parse(snapshot.get("inProgressAt").asText());
        Instant resolvedAt = Instant.parse(snapshot.get("resolvedAt").asText());
        assertThat(inProgressAt).isAfterOrEqualTo(createdAt);
        // Dernière résolution (après la réouverture), pas la première.
        assertThat(resolvedAt).isAfter(firstResolution);
        assertThat(inProgressAt).isBefore(firstResolution);
        assertThat(snapshot.get("closedAt").isNull()).isTrue();
        assertThat(snapshot.get("statusChangedAt").asText()).isEqualTo(snapshot.get("resolvedAt").asText());

        // Aucune donnée personnelle ni contenu.
        List<String> fields = new ArrayList<>();
        snapshot.fieldNames().forEachRemaining(fields::add);
        assertThat(fields).doesNotContain("clientId", "clientEmail", "title", "description", "comments");
        assertThat(snapshot.toString()).doesNotContain("@", "Titre privé", "Description privée");
    }

    @Test
    void snapshotIsForAdminsOnlyAndPaginationIsValidated() throws Exception {
        call(caller(UserRole.AGENT), get("/api/claims/admin/stats-snapshot"), null, 403);
        call(caller(UserRole.CLIENT), get("/api/claims/admin/stats-snapshot"), null, 403);
        Caller admin = caller(UserRole.ADMIN);
        call(admin, get("/api/claims/admin/stats-snapshot").param("size", "0"), null, 400);
        call(admin, get("/api/claims/admin/stats-snapshot").param("size", "501"), null, 400);
        JsonNode page = call(admin, get("/api/claims/admin/stats-snapshot").param("size", "1"), null, 200);
        assertThat(page.get("size").asInt()).isEqualTo(1);
        assertThat(page.get("readAt").asText()).isNotBlank();
    }
}
