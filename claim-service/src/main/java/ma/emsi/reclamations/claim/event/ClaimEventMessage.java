package ma.emsi.reclamations.claim.event;

import java.time.Instant;
import java.util.Locale;
import ma.emsi.reclamations.claim.domain.ClaimStatus;
import ma.emsi.reclamations.claim.security.UserRole;

/**
 * Message JSON publié dans RabbitMQ : contrat partagé avec notification-service (et plus tard
 * stats-service). Ne contient QUE ces champs : aucune description, pièce jointe, commentaire,
 * donnée du modèle d'IA (confiance, version…), e-mail ni identifiant de l'auteur.
 *
 * @param previousStatus statut avant l'action (null à la création ou si le statut ne change pas)
 * @param agentId        agent affecté à la réclamation au moment de l'événement (null sinon)
 * @param actorRole      rôle de l'auteur : CLIENT, AGENT, ADMIN ou SYSTEM (classement automatique)
 */
public record ClaimEventMessage(
        String eventId,
        ClaimEventType type,
        Long claimId,
        String claimTitle,
        ClaimStatus previousStatus,
        ClaimStatus status,
        Long clientId,
        Long agentId,
        UserRole actorRole,
        Instant occurredAt) {

    /** Préfixe des clés de routage : claim.created, claim.status-changed, claim.assigned… */
    public static final String ROUTING_KEY_PREFIX = "claim.";

    public static ClaimEventMessage from(ClaimEvent event) {
        return new ClaimEventMessage(event.eventId(), event.type(), event.claimId(), event.claimTitle(),
                event.previousStatus(), event.status(), event.clientId(), event.assignedAgentId(),
                event.actorRole(), event.occurredAt());
    }

    /** CREATED → claim.created ; PUBLIC_COMMENT_ADDED → claim.public-comment-added. */
    public static String routingKey(ClaimEventType type) {
        return ROUTING_KEY_PREFIX + type.name().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    public String routingKey() {
        return routingKey(type);
    }
}
