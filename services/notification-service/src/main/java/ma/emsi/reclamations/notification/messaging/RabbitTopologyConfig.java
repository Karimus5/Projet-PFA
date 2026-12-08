package ma.emsi.reclamations.notification.messaging;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.BindingBuilder;
import org.springframework.amqp.core.Declarable;
import org.springframework.amqp.core.Declarables;
import org.springframework.amqp.core.DirectExchange;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.core.QueueBuilder;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.support.converter.Jackson2JsonMessageConverter;
import org.springframework.amqp.support.converter.MessageConverter;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Déclare (dès que la connexion au broker s'ouvre, par le RabbitAdmin de Spring Boot) :
 * <pre>
 * reclamations.claims (topic, publié par claim-service)
 *    └─ claim.created | claim.status-changed | claim.assigned | claim.public-comment-added
 *         → notification-service.claim-events (durable, dead letter ↓)
 * reclamations.dead-letter (direct)
 *    └─ notification-service.claim-events.dlq → notification-service.claim-events.dlq (durable)
 * </pre>
 * Un message qui échoue 3 fois (voir spring.rabbitmq.listener.simple.retry) ou illisible est
 * rejeté sans remise en file : RabbitMQ le range dans la DLQ au lieu de le perdre ou de boucler.
 *
 * <p>Attention : RabbitMQ refuse de redéclarer une file existante avec d'autres arguments
 * (PRECONDITION_FAILED). Pour changer la dead letter, supprimer d'abord la file dans l'interface
 * de gestion.
 */
@Configuration(proxyBeanMethods = false)
public class RabbitTopologyConfig {

    @Bean
    TopicExchange claimEventsExchange(MessagingProperties properties) {
        return new TopicExchange(properties.exchange(), true, false);
    }

    @Bean
    DirectExchange deadLetterExchange(MessagingProperties properties) {
        return new DirectExchange(properties.deadLetterExchange(), true, false);
    }

    @Bean
    Queue notificationQueue(MessagingProperties properties) {
        return QueueBuilder.durable(properties.queue())
                .deadLetterExchange(properties.deadLetterExchange())
                .deadLetterRoutingKey(properties.deadLetterQueue())
                .build();
    }

    @Bean
    Queue deadLetterQueue(MessagingProperties properties) {
        return QueueBuilder.durable(properties.deadLetterQueue()).build();
    }

    @Bean
    Declarables notificationBindings(MessagingProperties properties, Queue notificationQueue, Queue deadLetterQueue,
                                     TopicExchange claimEventsExchange, DirectExchange deadLetterExchange) {
        List<Declarable> bindings = new ArrayList<>();
        for (String routingKey : properties.routingKeys()) {
            bindings.add(BindingBuilder.bind(notificationQueue).to(claimEventsExchange).with(routingKey));
        }
        Binding deadLetters = BindingBuilder.bind(deadLetterQueue).to(deadLetterExchange)
                .with(properties.deadLetterQueue());
        bindings.add(deadLetters);
        return new Declarables(bindings);
    }

    /**
     * JSON → {@link ClaimEventMessage}. Le type cible est déduit du paramètre de l'écouteur (et non
     * de l'en-tête __TypeId__ envoyé par claim-service, qui désigne une classe de claim-service).
     */
    @Bean
    MessageConverter claimEventMessageConverter(ObjectMapper objectMapper) {
        return new Jackson2JsonMessageConverter(objectMapper);
    }
}
