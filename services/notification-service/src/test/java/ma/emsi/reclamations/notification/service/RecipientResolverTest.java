package ma.emsi.reclamations.notification.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import ma.emsi.reclamations.notification.domain.NotificationType;
import ma.emsi.reclamations.notification.messaging.ClaimEventMessage;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Destinataires et textes pour chaque type d'événement (logique pure). */
class RecipientResolverTest {

    private static final long CLIENT = 7L;
    private static final long AGENT = 12L;

    private static ClaimEventMessage event(String type, String from, String to, Long agentId, String actorRole) {
        return new ClaimEventMessage("evt-1", type, 42L, "Colis jamais arrivé", from, to, CLIENT, agentId, actorRole,
                Instant.parse("2026-11-28T10:00:00Z"));
    }

    private static List<PlannedNotification> resolve(ClaimEventMessage event) {
        return RecipientResolver.resolve(event);
    }

    @Test
    void created_notifiesTheClient() {
        List<PlannedNotification> result = resolve(event("CREATED", null, "NEW", null, "CLIENT"));

        assertThat(result).singleElement().satisfies(p -> {
            assertThat(p.recipientId()).isEqualTo(CLIENT);
            assertThat(p.type()).isEqualTo(NotificationType.CLAIM_CREATED);
            assertThat(p.message()).isEqualTo("Votre réclamation « Colis jamais arrivé » a bien été enregistrée.");
        });
    }

    @ParameterizedTest
    @ValueSource(strings = {"ADMIN", "SYSTEM"})
    void classified_manuallyOrByAi_notifiesTheClient(String actor) {
        List<PlannedNotification> result = resolve(event("STATUS_CHANGED", "NEW", "CLASSIFIED", null, actor));

        assertThat(result).singleElement().satisfies(p -> {
            assertThat(p.recipientId()).isEqualTo(CLIENT);
            assertThat(p.type()).isEqualTo(NotificationType.CLAIM_CLASSIFIED);
        });
    }

    @Test
    void assignment_notifiesAgentAndClient() {
        List<PlannedNotification> result = resolve(event("ASSIGNED", "CLASSIFIED", "ASSIGNED", AGENT, "ADMIN"));

        assertThat(result).extracting(PlannedNotification::recipientId).containsExactly(AGENT, CLIENT);
        assertThat(result).extracting(PlannedNotification::type).containsOnly(NotificationType.CLAIM_ASSIGNED);
        assertThat(result.get(0).message()).isEqualTo("La réclamation « Colis jamais arrivé » vous a été affectée.");
        assertThat(result.get(1).message()).contains("confiée à un agent");
    }

    @Test
    void reassignment_notifiesNewAgentAndClient() {
        List<PlannedNotification> result = resolve(event("ASSIGNED", "IN_PROGRESS", "IN_PROGRESS", 13L, "ADMIN"));

        assertThat(result).extracting(PlannedNotification::recipientId).containsExactly(13L, CLIENT);
        assertThat(result.get(1).message()).contains("confiée à un autre agent");
    }

    @Test
    void assignmentToServiceOnly_notifiesOnlyTheClient() {
        List<PlannedNotification> result = resolve(event("ASSIGNED", "CLASSIFIED", "CLASSIFIED", null, "AGENT"));

        assertThat(result).singleElement().satisfies(p -> {
            assertThat(p.recipientId()).isEqualTo(CLIENT);
            assertThat(p.message()).contains("transmise au service compétent");
        });
    }

    @Test
    void statusChangedToAssigned_isCoveredByTheAssignedEvent() {
        assertThat(resolve(event("STATUS_CHANGED", "CLASSIFIED", "ASSIGNED", AGENT, "ADMIN"))).isEmpty();
    }

    @Test
    void staffStatusChanges_notifyOnlyTheClient() {
        assertThat(resolve(event("STATUS_CHANGED", "ASSIGNED", "IN_PROGRESS", AGENT, "AGENT")))
                .singleElement().satisfies(p -> {
                    assertThat(p.recipientId()).isEqualTo(CLIENT);
                    assertThat(p.type()).isEqualTo(NotificationType.CLAIM_IN_PROGRESS);
                });
        assertThat(resolve(event("STATUS_CHANGED", "IN_PROGRESS", "RESOLVED", AGENT, "AGENT")))
                .singleElement().satisfies(p -> {
                    assertThat(p.recipientId()).isEqualTo(CLIENT);
                    assertThat(p.type()).isEqualTo(NotificationType.CLAIM_RESOLVED);
                });
        assertThat(resolve(event("STATUS_CHANGED", "NEW", "REJECTED", null, "ADMIN")))
                .singleElement().satisfies(p -> {
                    assertThat(p.recipientId()).isEqualTo(CLIENT);
                    assertThat(p.type()).isEqualTo(NotificationType.CLAIM_REJECTED);
                });
    }

    @Test
    void clientClosesOrReopens_notifiesTheAgentNotTheClient() {
        assertThat(resolve(event("STATUS_CHANGED", "RESOLVED", "CLOSED", AGENT, "CLIENT")))
                .singleElement().satisfies(p -> {
                    assertThat(p.recipientId()).isEqualTo(AGENT);
                    assertThat(p.type()).isEqualTo(NotificationType.CLAIM_CLOSED);
                    assertThat(p.message()).isEqualTo("Le client a clôturé la réclamation « Colis jamais arrivé ».");
                });
        assertThat(resolve(event("STATUS_CHANGED", "RESOLVED", "IN_PROGRESS", AGENT, "CLIENT")))
                .singleElement().satisfies(p -> {
                    assertThat(p.recipientId()).isEqualTo(AGENT);
                    assertThat(p.type()).isEqualTo(NotificationType.CLAIM_REOPENED);
                });
    }

    @Test
    void clientActionWithoutAgent_notifiesNobody() {
        assertThat(resolve(event("STATUS_CHANGED", "RESOLVED", "CLOSED", null, "CLIENT"))).isEmpty();
    }

    @Test
    void publicComment_notifiesTheOtherParty() {
        assertThat(resolve(event("PUBLIC_COMMENT_ADDED", null, "IN_PROGRESS", AGENT, "CLIENT")))
                .singleElement().satisfies(p -> {
                    assertThat(p.recipientId()).isEqualTo(AGENT);
                    assertThat(p.type()).isEqualTo(NotificationType.NEW_COMMENT);
                });
        assertThat(resolve(event("PUBLIC_COMMENT_ADDED", null, "IN_PROGRESS", AGENT, "AGENT")))
                .singleElement().satisfies(p -> assertThat(p.recipientId()).isEqualTo(CLIENT));
        assertThat(resolve(event("PUBLIC_COMMENT_ADDED", null, "NEW", null, "ADMIN")))
                .singleElement().satisfies(p -> assertThat(p.recipientId()).isEqualTo(CLIENT));
        // Client qui écrit avant toute affectation : personne à prévenir.
        assertThat(resolve(event("PUBLIC_COMMENT_ADDED", null, "NEW", null, "CLIENT"))).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"CLASSIFICATION_CHANGED", "AUTO_CLASSIFIED", "CLASSIFICATION_FEEDBACK", "UNKNOWN_TYPE"})
    void internalOrUnknownEvents_notifyNobody(String type) {
        assertThat(resolve(event(type, "NEW", "CLASSIFIED", AGENT, "SYSTEM"))).isEmpty();
    }

    @Test
    void messagesStayShort_andNeverContainMoreThanTheTitle() {
        String longTitle = "Problème ".repeat(30);
        ClaimEventMessage event = new ClaimEventMessage("evt-2", "CREATED", 42L, longTitle, null, "NEW", CLIENT,
                null, "CLIENT", Instant.now());

        String message = resolve(event).get(0).message();
        assertThat(message).hasSizeLessThan(160).contains("…");
        assertThat(RecipientResolver.quotedTitle(event)).hasSize(RecipientResolver.MAX_TITLE_LENGTH + 4);
    }

    @Test
    void missingTitle_usesTheClaimNumber() {
        ClaimEventMessage event = new ClaimEventMessage("evt-3", "CREATED", 42L, "  ", null, "NEW", CLIENT, null,
                "CLIENT", Instant.now());

        assertThat(resolve(event).get(0).message()).isEqualTo("Votre réclamation n° 42 a bien été enregistrée.");
    }
}
