package ma.emsi.reclamations.claim.event;

/**
 * Point d'extension pour diffuser les événements des réclamations.
 *
 * <p>Implémentations : {@link RabbitClaimEventPublisher} (@Primary, RabbitMQ, actif par défaut) et
 * {@link LoggingClaimEventPublisher} (journalisation seule, utilisée quand
 * {@code claims.events.rabbitmq.enabled=false}, par exemple dans les tests).
 *
 * <p>Appelé uniquement après le commit de la transaction ({@link ClaimEventDispatcher}) :
 * une implémentation n'a donc jamais à gérer un événement d'une transaction annulée.
 */
public interface ClaimEventPublisher {

    void publish(ClaimEvent event);
}
