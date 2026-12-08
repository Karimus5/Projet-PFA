package ma.emsi.reclamations.claim.event;

import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpException;
import org.springframework.amqp.core.MessageDeliveryMode;
import org.springframework.amqp.rabbit.core.RabbitOperations;

/**
 * Publie les événements dans RabbitMQ (exchange topic, une clé de routage par type), à la place de
 * {@link LoggingClaimEventPublisher} (bean @Primary déclaré par {@link RabbitEventConfig}).
 *
 * <p><b>Jamais bloquant</b> : {@link #publish} est appelé après le commit, dans le fil de la
 * requête HTTP ; il ne fait que déposer le message dans une file en mémoire. Un fil dédié l'envoie
 * ensuite. Broker arrêté, injoignable ou file pleine → avertissement dans les logs, et l'événement
 * est perdu (la réclamation, elle, est bien enregistrée). Dès que le broker revient, la connexion
 * est rétablie automatiquement au prochain envoi.
 */
public class RabbitClaimEventPublisher implements ClaimEventPublisher, AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(RabbitClaimEventPublisher.class);

    private final RabbitOperations rabbit;
    private final String exchange;
    private final Executor sender;

    /** @param sender exécute l'envoi (fil dédié en production ; synchrone dans les tests unitaires) */
    public RabbitClaimEventPublisher(RabbitOperations rabbit, String exchange, Executor sender) {
        this.rabbit = rabbit;
        this.exchange = exchange;
        this.sender = sender;
    }

    @Override
    public void publish(ClaimEvent event) {
        ClaimEventMessage message = ClaimEventMessage.from(event);
        try {
            sender.execute(() -> send(message));
        } catch (RejectedExecutionException e) {
            log.warn("Événement {} ({}, réclamation {}) non publié : file d'envoi pleine ou arrêtée",
                    message.eventId(), message.type(), message.claimId());
        }
    }

    /** Arrêt du service : laisse 5 s au fil d'envoi pour vider la file (appelé par Spring). */
    @Override
    public void close() throws InterruptedException {
        if (sender instanceof ExecutorService executor) {
            executor.shutdown();
            if (!executor.awaitTermination(5, TimeUnit.SECONDS)) {
                log.warn("{} événement(s) non publié(s) à l'arrêt du service", executor.shutdownNow().size());
            }
        }
    }

    void send(ClaimEventMessage message) {
        try {
            rabbit.convertAndSend(exchange, message.routingKey(), message, amqpMessage -> {
                amqpMessage.getMessageProperties().setMessageId(message.eventId());
                amqpMessage.getMessageProperties().setDeliveryMode(MessageDeliveryMode.PERSISTENT);
                return amqpMessage;
            });
            log.debug("Événement {} publié ({})", message.eventId(), message.routingKey());
        } catch (AmqpException e) {
            log.warn("RabbitMQ indisponible : événement {} ({}, réclamation {}) non publié ({})",
                    message.eventId(), message.type(), message.claimId(), e.getMessage());
        } catch (RuntimeException e) {
            log.warn("Échec inattendu de publication de l'événement {} ({}, réclamation {})",
                    message.eventId(), message.type(), message.claimId(), e);
        }
    }
}
