package ma.emsi.reclamations.claim.event;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import java.net.ConnectException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.RejectedExecutionException;
import ma.emsi.reclamations.claim.domain.ClaimStatus;
import ma.emsi.reclamations.claim.security.UserRole;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.amqp.AmqpConnectException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageDeliveryMode;
import org.springframework.amqp.core.MessagePostProcessor;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.rabbit.core.RabbitOperations;
import org.springframework.amqp.support.converter.Jackson2JsonMessageConverter;

/** Contenu des messages publiés et comportement en cas de panne (sans broker). */
class RabbitClaimEventPublisherTest {

    private static final String EXCHANGE = "reclamations.claims";

    /** Même configuration que l'ObjectMapper de Spring Boot (dates ISO-8601). */
    private final ObjectMapper json = new ObjectMapper().registerModule(new JavaTimeModule())
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private final RabbitOperations rabbit = mock(RabbitOperations.class);
    private final RabbitClaimEventPublisher publisher = new RabbitClaimEventPublisher(rabbit, EXCHANGE, Runnable::run);

    /** Événement contenant volontairement des données qui ne doivent PAS sortir du service. */
    private static ClaimEvent sensitiveEvent(ClaimEventType type) {
        return new ClaimEvent("6f1c5f0e-1111-4c2a-9d7e-0123456789ab", type, 42L, "Colis jamais arrivé", 7L,
                ClaimStatus.NEW, ClaimStatus.CLASSIFIED, 3L, 4L, 12L, 99L, UserRole.SYSTEM,
                Instant.parse("2026-11-28T10:15:30Z"), "confidence=0.92;model=v1.0.0",
                "Livraison", "Service Livraison", "Agent Dupont", Instant.parse("2026-11-28T10:15:00Z"));
    }

    @Test
    void messageContainsOnlyAllowedFields() throws Exception {
        publisher.publish(sensitiveEvent(ClaimEventType.AUTO_CLASSIFIED));

        ArgumentCaptor<Object> payload = ArgumentCaptor.forClass(Object.class);
        verify(rabbit).convertAndSend(eq(EXCHANGE), eq("claim.auto-classified"), payload.capture(),
                any(MessagePostProcessor.class));

        // Sérialisé exactement comme en production (Jackson2JsonMessageConverter).
        Message message = new Jackson2JsonMessageConverter(json).toMessage(payload.getValue(), new MessageProperties());
        String body = new String(message.getBody(), StandardCharsets.UTF_8);
        JsonNode node = json.readTree(body);

        Set<String> fields = new HashSet<>();
        node.fieldNames().forEachRemaining(fields::add);
        assertThat(fields).containsExactlyInAnyOrder("eventId", "type", "claimId", "claimTitle", "previousStatus",
                "status", "clientId", "agentId", "actorRole", "occurredAt",
                // étape 9a (statistiques) : référentiels, nom de l'agent, date de création
                "categoryId", "categoryName", "serviceId", "serviceName", "agentName", "claimCreatedAt");
        assertThat(node.get("eventId").asText()).isEqualTo("6f1c5f0e-1111-4c2a-9d7e-0123456789ab");
        assertThat(node.get("type").asText()).isEqualTo("AUTO_CLASSIFIED");
        assertThat(node.get("claimTitle").asText()).isEqualTo("Colis jamais arrivé");
        assertThat(node.get("previousStatus").asText()).isEqualTo("NEW");
        assertThat(node.get("status").asText()).isEqualTo("CLASSIFIED");
        assertThat(node.get("clientId").asLong()).isEqualTo(7L);
        assertThat(node.get("agentId").asLong()).isEqualTo(12L);
        assertThat(node.get("actorRole").asText()).isEqualTo("SYSTEM");
        assertThat(node.get("occurredAt").asText()).isEqualTo("2026-11-28T10:15:30Z");
        assertThat(node.get("categoryId").asLong()).isEqualTo(3L);
        assertThat(node.get("categoryName").asText()).isEqualTo("Livraison");
        assertThat(node.get("serviceId").asLong()).isEqualTo(4L);
        assertThat(node.get("serviceName").asText()).isEqualTo("Service Livraison");
        assertThat(node.get("agentName").asText()).isEqualTo("Agent Dupont");
        assertThat(node.get("claimCreatedAt").asText()).isEqualTo("2026-11-28T10:15:00Z");
        // Ni donnée du modèle, ni auteur, ni e-mail.
        assertThat(body).doesNotContain("confidence", "model", "detail", "actorId", "99", "@");
    }

    @Test
    void messageIdIsTheEventIdAndMessageIsPersistent() {
        publisher.publish(sensitiveEvent(ClaimEventType.CREATED));

        ArgumentCaptor<MessagePostProcessor> processor = ArgumentCaptor.forClass(MessagePostProcessor.class);
        verify(rabbit).convertAndSend(eq(EXCHANGE), eq("claim.created"), any(Object.class), processor.capture());
        Message processed = processor.getValue().postProcessMessage(new Message(new byte[0], new MessageProperties()));
        assertThat(processed.getMessageProperties().getMessageId()).isEqualTo("6f1c5f0e-1111-4c2a-9d7e-0123456789ab");
        assertThat(processed.getMessageProperties().getDeliveryMode()).isEqualTo(MessageDeliveryMode.PERSISTENT);
    }

    @Test
    void oneRoutingKeyPerEventType() {
        assertThat(ClaimEventMessage.routingKey(ClaimEventType.CREATED)).isEqualTo("claim.created");
        assertThat(ClaimEventMessage.routingKey(ClaimEventType.STATUS_CHANGED)).isEqualTo("claim.status-changed");
        assertThat(ClaimEventMessage.routingKey(ClaimEventType.ASSIGNED)).isEqualTo("claim.assigned");
        assertThat(ClaimEventMessage.routingKey(ClaimEventType.PUBLIC_COMMENT_ADDED))
                .isEqualTo("claim.public-comment-added");
        assertThat(ClaimEventMessage.routingKey(ClaimEventType.CLASSIFICATION_FEEDBACK))
                .isEqualTo("claim.classification-feedback");
    }

    @Test
    void brokerDown_isSwallowed() {
        doThrow(new AmqpConnectException(new ConnectException("Connection refused")))
                .when(rabbit).convertAndSend(anyString(), anyString(), any(Object.class), any(MessagePostProcessor.class));

        assertThatCode(() -> publisher.publish(sensitiveEvent(ClaimEventType.CREATED))).doesNotThrowAnyException();
    }

    @Test
    void fullSendQueue_isSwallowedWithoutSending() {
        RabbitClaimEventPublisher saturated = new RabbitClaimEventPublisher(rabbit, EXCHANGE, task -> {
            throw new RejectedExecutionException("file pleine");
        });

        assertThatCode(() -> saturated.publish(sensitiveEvent(ClaimEventType.CREATED))).doesNotThrowAnyException();
        verify(rabbit, never()).convertAndSend(anyString(), anyString(), any(Object.class), any(MessagePostProcessor.class));
    }
}
