package ma.emsi.reclamations.stats.messaging;

import static ma.emsi.reclamations.stats.TestEvents.assigned;
import static ma.emsi.reclamations.stats.TestEvents.created;
import static ma.emsi.reclamations.stats.TestEvents.of;
import static ma.emsi.reclamations.stats.TestEvents.statusChanged;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.concurrent.atomic.AtomicLong;
import ma.emsi.reclamations.stats.domain.ClaimStats;
import ma.emsi.reclamations.stats.domain.ClaimStatsRepository;
import ma.emsi.reclamations.stats.domain.ClaimStatus;
import ma.emsi.reclamations.stats.domain.ProcessedEventRepository;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.Declarables;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.support.converter.MessageConverter;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.context.SpringBootTest;

/**
 * Consommation des événements (sans broker) : chaque type, idempotence, désordre, rejet vers la
 * dead letter, contrat JSON réel de claim-service, topologie. Réclamations 1 000+.
 */
@SpringBootTest
class StatsIngestionTest {

    private static final AtomicLong IDS = new AtomicLong(1_000);
    private static final Instant T0 = Instant.parse("2031-03-02T08:00:00Z");

    /** Corps exact produit par claim-service depuis l'étape 9a (champs enrichis). */
    private static final String CLAIM_SERVICE_JSON = """
            {"eventId":"9a9a9a9a-1111-4c2a-9d7e-0123456789ab","type":"ASSIGNED","claimId":%d,\
            "claimTitle":"Double facturation","previousStatus":"CLASSIFIED","status":"ASSIGNED",\
            "clientId":2001,"agentId":2002,"actorRole":"ADMIN","occurredAt":"2031-03-02T09:00:00.123456Z",\
            "categoryId":1,"categoryName":"Facturation","serviceId":1,"serviceName":"Facturation",\
            "agentName":"Agent Dupont","claimCreatedAt":"2031-03-02T08:00:00Z"}""";

    @Autowired
    private ClaimEventListener listener;
    @Autowired
    private ClaimStatsRepository stats;
    @Autowired
    private ProcessedEventRepository processed;
    @Autowired
    private MessageConverter converter;
    @Autowired
    @Qualifier("statsQueue")
    private Queue statsQueue;
    @Autowired
    private Declarables statsBindings;

    private static long claim() {
        return IDS.incrementAndGet();
    }

    private ClaimStats row(long claimId) {
        return stats.findById(claimId).orElseThrow();
    }

    @Test
    void createdEventCreatesTheRow() {
        long id = claim();
        listener.onClaimEvent(created(id, T0).build());

        ClaimStats row = row(id);
        assertThat(row.getStatus()).isEqualTo(ClaimStatus.NEW);
        assertThat(row.getCreatedAt()).isEqualTo(T0);
        assertThat(row.getCategoryId()).isNull();
        assertThat(row.getAgentId()).isNull();
        assertThat(row.getSource()).isEqualTo(ClaimStats.Source.EVENT);
    }

    @Test
    void eachEventTypeUpdatesStateAndMilestones() {
        long id = claim();
        listener.onClaimEvent(created(id, T0).build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(60), T0, "NEW", "CLASSIFIED")
                .classified(1, "Facturation", 1, "Facturation").build());
        listener.onClaimEvent(of("CLASSIFICATION_CHANGED", id, T0.plusSeconds(120), T0, "CLASSIFIED")
                .classified(2, "Livraison", 3, "Livraison").build());
        listener.onClaimEvent(assigned(id, T0.plusSeconds(180), T0, "CLASSIFIED")
                .classified(2, "Livraison", 3, "Livraison").agent(50, "Agent A").build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(181), T0, "CLASSIFIED", "ASSIGNED")
                .classified(2, "Livraison", 3, "Livraison").agent(50, "Agent A").build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(3600), T0, "ASSIGNED", "IN_PROGRESS")
                .classified(2, "Livraison", 3, "Livraison").agent(50, "Agent A").build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(7200), T0, "IN_PROGRESS", "RESOLVED")
                .classified(2, "Livraison", 3, "Livraison").agent(50, "Agent A").build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(9000), T0, "RESOLVED", "CLOSED")
                .classified(2, "Livraison", 3, "Livraison").agent(50, "Agent A").build());

        ClaimStats row = row(id);
        assertThat(row.getStatus()).isEqualTo(ClaimStatus.CLOSED);
        assertThat(row.getCategoryName()).isEqualTo("Livraison");
        assertThat(row.getServiceId()).isEqualTo(3L);
        assertThat(row.getAgentId()).isEqualTo(50L);
        assertThat(row.getAgentName()).isEqualTo("Agent A");
        assertThat(row.getInProgressAt()).isEqualTo(T0.plusSeconds(3600));
        assertThat(row.getResolvedAt()).isEqualTo(T0.plusSeconds(7200));
        assertThat(row.getClosedAt()).isEqualTo(T0.plusSeconds(9000));
        assertThat(row.getRejectedAt()).isNull();
    }

    @Test
    void rejectionIsRecorded() {
        long id = claim();
        listener.onClaimEvent(created(id, T0).build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(30), T0, "NEW", "REJECTED").build());
        assertThat(row(id).getStatus()).isEqualTo(ClaimStatus.REJECTED);
        assertThat(row(id).getRejectedAt()).isEqualTo(T0.plusSeconds(30));
    }

    @Test
    void duplicateDeliveryIsAppliedOnce() {
        long id = claim();
        var event = statusChanged(id, T0.plusSeconds(10), T0, "ASSIGNED", "IN_PROGRESS").agent(51, "Agent B").build();
        listener.onClaimEvent(created(id, T0).build());
        listener.onClaimEvent(event);
        long versionAfterFirst = processed.count();
        listener.onClaimEvent(event); // même eventId : ignoré
        listener.onClaimEvent(event);

        assertThat(processed.count()).isEqualTo(versionAfterFirst);
        assertThat(processed.existsById(event.eventId())).isTrue();
        assertThat(row(id).getStatus()).isEqualTo(ClaimStatus.IN_PROGRESS);
    }

    @Test
    void outOfOrderEventsKeepTheMostRecentStateAndAllMilestones() {
        long id = claim();
        // Arrivée : RESOLVED (T+2 h), puis IN_PROGRESS (T+1 h, en retard), puis CREATED (en retard).
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(7200), T0, "IN_PROGRESS", "RESOLVED")
                .agent(52, "Agent C").build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(3600), T0, "ASSIGNED", "IN_PROGRESS")
                .agent(52, "Agent C").build());
        listener.onClaimEvent(created(id, T0).build());

        ClaimStats row = row(id);
        assertThat(row.getStatus()).as("l'état le plus récent reste").isEqualTo(ClaimStatus.RESOLVED);
        assertThat(row.getAgentId()).isEqualTo(52L);
        assertThat(row.getInProgressAt()).isEqualTo(T0.plusSeconds(3600));
        assertThat(row.getResolvedAt()).isEqualTo(T0.plusSeconds(7200));
        assertThat(row.getCreatedAt()).isEqualTo(T0);
    }

    @Test
    void reopeningKeepsTheFirstTakeChargeAndTheLastResolution() {
        long id = claim();
        listener.onClaimEvent(created(id, T0).build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(100), T0, "ASSIGNED", "IN_PROGRESS").build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(200), T0, "IN_PROGRESS", "RESOLVED").build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(300), T0, "RESOLVED", "IN_PROGRESS").build());
        assertThat(row(id).getStatus()).isEqualTo(ClaimStatus.IN_PROGRESS);
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(400), T0, "IN_PROGRESS", "RESOLVED").build());

        ClaimStats row = row(id);
        assertThat(row.getInProgressAt()).isEqualTo(T0.plusSeconds(100));
        assertThat(row.getResolvedAt()).isEqualTo(T0.plusSeconds(400));
    }

    @Test
    void assignmentEventOfAnAlreadyStartedClaimDoesNotMoveTheTakeChargeDate() {
        long id = claim();
        listener.onClaimEvent(created(id, T0).build());
        listener.onClaimEvent(statusChanged(id, T0.plusSeconds(100), T0, "ASSIGNED", "IN_PROGRESS").agent(53, "A").build());
        // Réaffectation (statut conservé IN_PROGRESS) : l'agent change, pas la prise en charge.
        listener.onClaimEvent(assigned(id, T0.plusSeconds(500), T0, "IN_PROGRESS").agent(54, "B").build());
        assertThat(row(id).getAgentId()).isEqualTo(54L);
        assertThat(row(id).getInProgressAt()).isEqualTo(T0.plusSeconds(100));
    }

    @Test
    void unhandledTypesAreIgnoredAndInvalidEventsGoToTheDeadLetter() {
        long id = claim();
        listener.onClaimEvent(of("PUBLIC_COMMENT_ADDED", id, T0, T0, "NEW").build());
        listener.onClaimEvent(of("CLASSIFICATION_FEEDBACK", id, T0, T0, "NEW").build());
        assertThat(stats.findById(id)).isEmpty();

        assertThatThrownBy(() -> listener.onClaimEvent(of("CREATED", id, T0, T0, "INCONNU").build()))
                .isInstanceOf(AmqpRejectAndDontRequeueException.class);
        assertThatThrownBy(() -> listener.onClaimEvent(created(id, T0).id(" ").build()))
                .isInstanceOf(AmqpRejectAndDontRequeueException.class);
        assertThatThrownBy(() -> listener.onClaimEvent(created(id, null).build()))
                .isInstanceOf(AmqpRejectAndDontRequeueException.class);
        assertThat(stats.findById(id)).isEmpty();
    }

    @Test
    void realClaimServiceJsonIsRead() {
        long id = claim();
        MessageProperties properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        properties.setHeader("__TypeId__", "ma.emsi.reclamations.claim.event.ClaimEventMessage");
        properties.setInferredArgumentType(ClaimEventMessage.class);
        Object payload = converter.fromMessage(new Message(
                CLAIM_SERVICE_JSON.formatted(id).getBytes(StandardCharsets.UTF_8), properties));

        assertThat(payload).isInstanceOf(ClaimEventMessage.class);
        listener.onClaimEvent((ClaimEventMessage) payload);
        ClaimStats row = row(id);
        assertThat(row.getStatus()).isEqualTo(ClaimStatus.ASSIGNED);
        assertThat(row.getAgentName()).isEqualTo("Agent Dupont");
        assertThat(row.getCategoryName()).isEqualTo("Facturation");
        assertThat(row.getCreatedAt()).isEqualTo(Instant.parse("2031-03-02T08:00:00Z"));
        assertThat(row.getStateAt()).isEqualTo(Instant.parse("2031-03-02T09:00:00.123456Z"));
    }

    @Test
    void topologyHasADeadLetterAndOnlyUsefulRoutingKeys() {
        assertThat(statsQueue.getName()).isEqualTo("stats-service.claim-events");
        assertThat(statsQueue.getArguments()).containsEntry("x-dead-letter-exchange", "reclamations.dead-letter")
                .containsEntry("x-dead-letter-routing-key", "stats-service.claim-events.dlq");
        assertThat(statsBindings.getDeclarablesByType(Binding.class))
                .filteredOn(b -> b.getDestination().equals("stats-service.claim-events"))
                .extracting(Binding::getRoutingKey)
                .containsExactlyInAnyOrder("claim.created", "claim.status-changed", "claim.assigned",
                        "claim.classification-changed");
    }
}
