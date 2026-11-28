package ma.emsi.reclamations.claim.event;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Journalise l'événement, sans broker. Remplacée par {@link RabbitClaimEventPublisher} (@Primary)
 * quand RabbitMQ est activé (défaut) ; reste le publieur des tests (claims.events.rabbitmq.enabled=false).
 */
@Component
public class LoggingClaimEventPublisher implements ClaimEventPublisher {

    private static final Logger log = LoggerFactory.getLogger(LoggingClaimEventPublisher.class);

    @Override
    public void publish(ClaimEvent event) {
        log.info("Événement {} : réclamation {} ({} -> {}), service {}, agent {}, par {} {}{}",
                event.type(), event.claimId(), event.previousStatus(), event.status(),
                event.serviceId(), event.assignedAgentId(), event.actorRole(), event.actorId(),
                event.detail() == null ? "" : " [" + event.detail() + "]");
    }
}
