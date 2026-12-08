package ma.emsi.reclamations.claim.event;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.springframework.amqp.core.TopicExchange;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.amqp.support.converter.Jackson2JsonMessageConverter;
import org.springframework.amqp.support.converter.MessageConverter;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.scheduling.concurrent.CustomizableThreadFactory;

/**
 * Branche RabbitMQ (claims.events.rabbitmq.enabled, true par défaut ; false dans les tests) :
 * <ul>
 *   <li>exchange topic durable {@code reclamations.claims}, déclaré dès que la connexion s'ouvre
 *       (les consommateurs déclarent et lient leurs propres files) ;</li>
 *   <li>messages JSON ({@link ClaimEventMessage}) ;</li>
 *   <li>{@link RabbitClaimEventPublisher} @Primary : remplace {@link LoggingClaimEventPublisher}
 *       sans modifier ClaimService ni ClaimEventDispatcher.</li>
 * </ul>
 * L'exécuteur d'envoi n'est PAS un bean (un bean Executor désactiverait celui de Spring Boot) :
 * il appartient au publieur, qui l'arrête proprement.
 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(prefix = "claims.events.rabbitmq", name = "enabled", havingValue = "true", matchIfMissing = true)
public class RabbitEventConfig {

    @Bean
    TopicExchange claimEventsExchange(RabbitEventProperties properties) {
        return new TopicExchange(properties.exchange(), true, false);
    }

    @Bean
    MessageConverter claimEventMessageConverter(ObjectMapper objectMapper) {
        return new Jackson2JsonMessageConverter(objectMapper);
    }

    @Bean
    @Primary
    RabbitClaimEventPublisher rabbitClaimEventPublisher(RabbitTemplate rabbitTemplate,
                                                       RabbitEventProperties properties) {
        ThreadPoolExecutor sender = new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS,
                new ArrayBlockingQueue<>(properties.queueCapacity()),
                daemonThreads(), new ThreadPoolExecutor.AbortPolicy());
        return new RabbitClaimEventPublisher(rabbitTemplate, properties.exchange(), sender);
    }

    private static CustomizableThreadFactory daemonThreads() {
        CustomizableThreadFactory factory = new CustomizableThreadFactory("claim-events-");
        factory.setDaemon(true);
        return factory;
    }
}
