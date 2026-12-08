package ma.emsi.reclamations.notification.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.notNullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.time.Instant;
import java.util.UUID;
import ma.emsi.reclamations.notification.domain.NotificationRepository;
import ma.emsi.reclamations.notification.messaging.ClaimEventMessage;
import ma.emsi.reclamations.notification.service.InvalidEventException;
import ma.emsi.reclamations.notification.service.NotificationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

/**
 * API /api/notifications (MockMvc, H2, en-têtes de la gateway simulés) et création des
 * notifications à partir des événements. Aucun broker : les événements sont passés directement
 * au service, comme le ferait l'écouteur RabbitMQ.
 */
@SpringBootTest
@AutoConfigureMockMvc
class NotificationApiIntegrationTest {

    private static final long CLIENT = 1001L;
    private static final long OTHER_CLIENT = 1002L;
    private static final long AGENT = 1003L;

    @Autowired
    private MockMvc mvc;
    @Autowired
    private NotificationService service;
    @Autowired
    private NotificationRepository repository;

    private long claimSeq = 500;

    @BeforeEach
    void cleanDatabase() {
        repository.deleteAll();
    }

    private ClaimEventMessage event(String type, String from, String to, Long agentId, String actor, Instant at) {
        return new ClaimEventMessage(UUID.randomUUID().toString(), type, ++claimSeq, "Réclamation de test", from, to,
                CLIENT, agentId, actor, at);
    }

    private static MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder request, long userId, String role) {
        return request.header("X-User-Id", String.valueOf(userId)).header("X-User-Role", role);
    }

    private long firstNotificationId(long userId, String role) throws Exception {
        String body = mvc.perform(as(get("/api/notifications"), userId, role))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return ((Number) JsonPath.read(body, "$.content[0].id")).longValue();
    }

    // --- Création à partir des événements ---------------------------------------------------------

    @Test
    void assignment_createsOneNotificationForTheAgentAndOneForTheClient() throws Exception {
        service.handle(event("ASSIGNED", "CLASSIFIED", "ASSIGNED", AGENT, "ADMIN", Instant.now()));

        mvc.perform(as(get("/api/notifications"), AGENT, "AGENT"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content", hasSize(1)))
                .andExpect(jsonPath("$.content[0].type").value("CLAIM_ASSIGNED"))
                .andExpect(jsonPath("$.content[0].message").value("La réclamation « Réclamation de test » vous a été affectée."))
                .andExpect(jsonPath("$.content[0].claimId").value((int) claimSeq))
                .andExpect(jsonPath("$.content[0].claimStatus").value("ASSIGNED"))
                .andExpect(jsonPath("$.content[0].read").value(false))
                .andExpect(jsonPath("$.content[0].readAt").doesNotExist());
        mvc.perform(as(get("/api/notifications/unread-count"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.count").value(1));
    }

    @Test
    void sameEventDeliveredTwice_createsNotificationsOnce() {
        ClaimEventMessage event = event("ASSIGNED", "CLASSIFIED", "ASSIGNED", AGENT, "ADMIN", Instant.now());

        assertThat(service.handle(event)).isEqualTo(2);
        assertThat(service.handle(event)).isZero();
        assertThat(repository.count()).isEqualTo(2);
    }

    @Test
    void eventWithoutNotification_createsNothing() {
        assertThat(service.handle(event("CLASSIFICATION_FEEDBACK", "CLASSIFIED", "CLASSIFIED", AGENT, "AGENT",
                Instant.now()))).isZero();
        assertThat(repository.count()).isZero();
    }

    @Test
    void invalidEvent_isRejected() {
        ClaimEventMessage noId = new ClaimEventMessage(" ", "CREATED", 1L, "x", null, "NEW", CLIENT, null, "CLIENT",
                Instant.now());
        ClaimEventMessage noClaim = new ClaimEventMessage("evt", "CREATED", null, "x", null, "NEW", CLIENT, null,
                "CLIENT", Instant.now());

        assertThatThrownBy(() -> service.handle(noId)).isInstanceOf(InvalidEventException.class);
        assertThatThrownBy(() -> service.handle(noClaim)).isInstanceOf(InvalidEventException.class);
        assertThatThrownBy(() -> service.handle(null)).isInstanceOf(InvalidEventException.class);
    }

    // --- Isolation entre utilisateurs -----------------------------------------------------------

    @Test
    void usersNeverSeeOrModifyNotificationsOfOthers() throws Exception {
        service.handle(event("CREATED", null, "NEW", null, "CLIENT", Instant.now()));
        long clientNotification = firstNotificationId(CLIENT, "CLIENT");

        mvc.perform(as(get("/api/notifications"), OTHER_CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.content", hasSize(0)))
                .andExpect(jsonPath("$.totalElements").value(0));
        mvc.perform(as(get("/api/notifications/unread-count"), OTHER_CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.count").value(0));
        // Même réponse qu'une notification inexistante : 404.
        mvc.perform(as(patch("/api/notifications/" + clientNotification + "/read"), OTHER_CLIENT, "CLIENT"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.message").value("Notification introuvable : " + clientNotification));
        mvc.perform(as(patch("/api/notifications/999999/read"), OTHER_CLIENT, "CLIENT"))
                .andExpect(status().isNotFound());
        // « Tout marquer comme lu » d'un autre utilisateur ne touche pas aux siennes.
        mvc.perform(as(patch("/api/notifications/read-all"), OTHER_CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.updated").value(0));
        mvc.perform(as(get("/api/notifications/unread-count"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.count").value(1));
    }

    @Test
    void identityComesOnlyFromGatewayHeaders() throws Exception {
        mvc.perform(get("/api/notifications"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.message").value("Authentification requise"));
        mvc.perform(get("/api/notifications").header("X-User-Id", "abc").header("X-User-Role", "CLIENT"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/notifications").header("X-User-Id", "0").header("X-User-Role", "CLIENT"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/notifications").header("X-User-Id", "5").header("X-User-Role", "SYSTEM"))
                .andExpect(status().isUnauthorized());
        // Un paramètre de requête ne permet pas de lire les notifications d'un autre.
        service.handle(event("CREATED", null, "NEW", null, "CLIENT", Instant.now()));
        mvc.perform(as(get("/api/notifications").param("recipientId", String.valueOf(CLIENT)), OTHER_CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.content", hasSize(0)));
    }

    // --- Marquage comme lu ------------------------------------------------------------------------

    @Test
    void markRead_isIdempotentAndUpdatesTheCounter() throws Exception {
        service.handle(event("CREATED", null, "NEW", null, "CLIENT", Instant.now()));
        service.handle(event("CREATED", null, "NEW", null, "CLIENT", Instant.now()));
        long id = firstNotificationId(CLIENT, "CLIENT");

        String first = mvc.perform(as(patch("/api/notifications/" + id + "/read"), CLIENT, "CLIENT"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.read").value(true))
                .andExpect(jsonPath("$.readAt", notNullValue()))
                .andReturn().getResponse().getContentAsString();
        String second = mvc.perform(as(patch("/api/notifications/" + id + "/read"), CLIENT, "CLIENT"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertThat((String) JsonPath.read(second, "$.readAt")).isEqualTo(JsonPath.read(first, "$.readAt"));

        mvc.perform(as(get("/api/notifications/unread-count"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.count").value(1));
    }

    @Test
    void markAllRead_onlyCountsUnreadOnes() throws Exception {
        for (int i = 0; i < 3; i++) {
            service.handle(event("CREATED", null, "NEW", null, "CLIENT", Instant.now()));
        }
        mvc.perform(as(patch("/api/notifications/" + firstNotificationId(CLIENT, "CLIENT") + "/read"), CLIENT, "CLIENT"))
                .andExpect(status().isOk());

        mvc.perform(as(patch("/api/notifications/read-all"), CLIENT, "CLIENT"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updated").value(2));
        mvc.perform(as(get("/api/notifications/unread-count"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.count").value(0));
        mvc.perform(as(patch("/api/notifications/read-all"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.updated").value(0));
    }

    // --- Liste, filtre, pagination ----------------------------------------------------------------

    @Test
    void list_isPaginatedNewestFirstAndFiltersReadState() throws Exception {
        Instant base = Instant.parse("2026-11-01T08:00:00Z");
        for (int i = 0; i < 12; i++) {
            service.handle(event("CREATED", null, "NEW", null, "CLIENT", base.plusSeconds(60L * i)));
        }
        long newest = firstNotificationId(CLIENT, "CLIENT");
        mvc.perform(as(patch("/api/notifications/" + newest + "/read"), CLIENT, "CLIENT")).andExpect(status().isOk());

        mvc.perform(as(get("/api/notifications").param("page", "0").param("size", "5"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.content", hasSize(5)))
                .andExpect(jsonPath("$.page").value(0))
                .andExpect(jsonPath("$.size").value(5))
                .andExpect(jsonPath("$.totalElements").value(12))
                .andExpect(jsonPath("$.totalPages").value(3))
                .andExpect(jsonPath("$.content[0].createdAt").value("2026-11-01T08:11:00Z"))
                .andExpect(jsonPath("$.content[4].createdAt").value("2026-11-01T08:07:00Z"));
        mvc.perform(as(get("/api/notifications").param("page", "2").param("size", "5"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.content", hasSize(2)))
                .andExpect(jsonPath("$.content[1].createdAt").value("2026-11-01T08:00:00Z"));
        // Défaut : 10 par page.
        mvc.perform(as(get("/api/notifications"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.content", hasSize(10)));

        mvc.perform(as(get("/api/notifications").param("read", "false"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.totalElements").value(11))
                .andExpect(jsonPath("$.content[0].read").value(false));
        mvc.perform(as(get("/api/notifications").param("read", "true"), CLIENT, "CLIENT"))
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.content[0].id").value((int) newest));
    }

    @Test
    void invalidPaginationParameters_give400() throws Exception {
        mvc.perform(as(get("/api/notifications").param("size", "0"), CLIENT, "CLIENT"))
                .andExpect(status().isBadRequest());
        mvc.perform(as(get("/api/notifications").param("size", "51"), CLIENT, "CLIENT"))
                .andExpect(status().isBadRequest());
        mvc.perform(as(get("/api/notifications").param("page", "-1"), CLIENT, "CLIENT"))
                .andExpect(status().isBadRequest());
        mvc.perform(as(get("/api/notifications").param("read", "peut-etre"), CLIENT, "CLIENT"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.status").value(400));
    }
}
