package ma.emsi.reclamations.claim.event;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Publication des événements dans RabbitMQ ({@code claims.events.rabbitmq.*}). La connexion au
 * broker (hôte, port, identifiants, délai) est dans {@code spring.rabbitmq.*}.
 *
 * @param enabled       false → seule la journalisation ({@link LoggingClaimEventPublisher}) reste active
 * @param exchange      exchange « topic » partagé avec les consommateurs
 * @param queueCapacity événements en attente d'envoi au maximum ; au-delà, ils sont abandonnés (log)
 */
@ConfigurationProperties(prefix = "claims.events.rabbitmq")
public record RabbitEventProperties(Boolean enabled, String exchange, Integer queueCapacity) {

    public static final String DEFAULT_EXCHANGE = "reclamations.claims";

    public RabbitEventProperties {
        enabled = enabled == null || enabled;
        exchange = exchange == null || exchange.isBlank() ? DEFAULT_EXCHANGE : exchange.trim();
        queueCapacity = queueCapacity == null || queueCapacity < 1 ? 1000 : queueCapacity;
    }
}
