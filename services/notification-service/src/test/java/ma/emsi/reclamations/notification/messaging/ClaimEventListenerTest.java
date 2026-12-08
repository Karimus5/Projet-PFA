package ma.emsi.reclamations.notification.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import ma.emsi.reclamations.notification.domain.Notification;
import ma.emsi.reclamations.notification.domain.NotificationRepository;
import ma.emsi.reclamations.notification.domain.NotificationType;
import org.junit.jupiter.api.BeforeEach;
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
 * Contrat avec claim-service (JSON réel, en-tête __TypeId__ d'une classe de claim-service),
 * rejet vers la dead letter et topologie déclarée. Sans broker.
 */
@SpringBootTest
class ClaimEventListenerTest {

    /** Corps exact produit par claim-service (RabbitClaimEventPublisher + Jackson). */
    private static final String CLAIM_SERVICE_JSON = """
            {"eventId":"0786bebe-e119-4e56-87e9-eb52eca48e9b","type":"ASSIGNED","claimId":77,\
            "claimTitle":"Double facturation","previousStatus":"CLASSIFIED","status":"ASSIGNED",\
            "clientId":2001,"agentId":2002,"actorRole":"ADMIN","occurredAt":"2026-11-28T12:41:34.174Z"}""";

    @Autowired
    private MessageConverter converter;
    @Autowired
    private ClaimEventListener listener;
    @Autowired
    private NotificationRepository repository;
    @Autowired
    @Qualifier("notificationQueue")
    private Queue notificationQueue;
    @Autowired
    private Declarables notificationBindings;

    @BeforeEach
    void cleanDatabase() {
        repository.deleteAll();
    }

    private Message claimServiceMessage(String json) {
        MessageProperties properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);
        properties.setHeader("__TypeId__", "ma.emsi.reclamations.claim.event.ClaimEventMessage");
        // Ce que fait Spring AMQP pour un @RabbitListener : type déduit du paramètre de la méthode.
        properties.setInferredArgumentType(ClaimEventMessage.class);
        return new Message(json.getBytes(StandardCharsets.UTF_8), properties);
    }

    @Test
    void claimServiceMessage_isReadAndCreatesNotifications() {
        Object payload = converter.fromMessage(claimServiceMessage(CLAIM_SERVICE_JSON));

        assertThat(payload).isInstanceOf(ClaimEventMessage.class);
        ClaimEventMessage event = (ClaimEventMessage) payload;
        assertThat(event.occurredAt()).isEqualTo(Instant.parse("2026-11-28T12:41:34.174Z"));

        listener.onClaimEvent(event);
        listener.onClaimEvent(event); // redélivrance : ignorée

        List<Notification> saved = repository.findAll();
        assertThat(saved).extracting(Notification::getRecipientId).containsExactlyInAnyOrder(2001L, 2002L);
        assertThat(saved).extracting(Notification::getType).containsOnly(NotificationType.CLAIM_ASSIGNED);
        assertThat(saved).extracting(Notification::getClaimId).containsOnly(77L);
    }

    @Test
    void unknownFieldsAreIgnored() {
        String withExtraField = CLAIM_SERVICE_JSON.replace("\"claimId\":77", "\"claimId\":77,\"futureField\":true");

        assertThat(converter.fromMessage(claimServiceMessage(withExtraField))).isInstanceOf(ClaimEventMessage.class);
    }

    @Test
    void invalidEvent_goesToDeadLetterWithoutRequeue() {
        ClaimEventMessage invalid = new ClaimEventMessage(null, "CREATED", 1L, "x", null, "NEW", 1L, null, "CLIENT",
                Instant.now());

        assertThatThrownBy(() -> listener.onClaimEvent(invalid)).isInstanceOf(AmqpRejectAndDontRequeueException.class);
        assertThat(repository.count()).isZero();
    }

    @Test
    void queueIsDurableWithDeadLetterAndBoundToUsefulKeysOnly() {
        assertThat(notificationQueue.getName()).isEqualTo("notification-service.claim-events");
        assertThat(notificationQueue.isDurable()).isTrue();
        assertThat(notificationQueue.getArguments()).containsAllEntriesOf(Map.of(
                "x-dead-letter-exchange", "reclamations.dead-letter",
                "x-dead-letter-routing-key", "notification-service.claim-events.dlq"));

        List<String> keys = notificationBindings.getDeclarablesByType(Binding.class).stream()
                .filter(b -> b.getDestination().equals("notification-service.claim-events"))
                .map(Binding::getRoutingKey).toList();
        assertThat(keys).containsExactlyInAnyOrder("claim.created", "claim.status-changed", "claim.assigned",
                "claim.public-comment-added");
        assertThat(notificationBindings.getDeclarablesByType(Binding.class))
                .anySatisfy(b -> {
                    assertThat(b.getExchange()).isEqualTo("reclamations.dead-letter");
                    assertThat(b.getDestination()).isEqualTo("notification-service.claim-events.dlq");
                });
    }
}
