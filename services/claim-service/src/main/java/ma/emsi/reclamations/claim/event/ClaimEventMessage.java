package ma.emsi.reclamations.claim.event;

import java.time.Instant;
import java.util.Locale;
import ma.emsi.reclamations.claim.domain.ClaimStatus;
import ma.emsi.reclamations.claim.security.UserRole;

/**
 * Message JSON publié dans RabbitMQ : contrat partagé avec notification-service et stats-service.
 * Ne contient QUE ces champs : aucune description, pièce jointe, commentaire, donnée du modèle
 * d'IA (confiance, version…), e-mail ni identifiant de l'auteur. Les champs ajoutés pour les
 * statistiques (étape 9a : catégorie, service, nom de l'agent, date de création) sont ignorés par
 * notification-service (champs inconnus ignorés par le convertisseur JSON de Spring Boot).
 *
 * @param previousStatus statut avant l'action (null à la création ou si le statut ne change pas)
 * @param agentId        agent affecté à la réclamation au moment de l'événement (null sinon)
 * @param actorRole      rôle de l'auteur : CLIENT, AGENT, ADMIN ou SYSTEM (classement automatique)
 * @param categoryId     catégorie actuelle (null si non classée), avec son nom {@code categoryName}
 * @param serviceId      service actuel (null si aucun), avec son nom {@code serviceName}
 * @param agentName      nom de l'agent affecté (null sans agent) ; jamais son e-mail
 * @param claimCreatedAt date de création de la réclamation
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
        Instant occurredAt,
        Long categoryId,
        String categoryName,
        Long serviceId,
        String serviceName,
        String agentName,
        Instant claimCreatedAt) {

    /** Préfixe des clés de routage : claim.created, claim.status-changed, claim.assigned… */
    public static final String ROUTING_KEY_PREFIX = "claim.";

    public static ClaimEventMessage from(ClaimEvent event) {
        return new ClaimEventMessage(event.eventId(), event.type(), event.claimId(), event.claimTitle(),
                event.previousStatus(), event.status(), event.clientId(), event.assignedAgentId(),
                event.actorRole(), event.occurredAt(), event.categoryId(), event.categoryName(),
                event.serviceId(), event.serviceName(), event.assignedAgentName(), event.claimCreatedAt());
    }

    /** CREATED → claim.created ; PUBLIC_COMMENT_ADDED → claim.public-comment-added. */
    public static String routingKey(ClaimEventType type) {
        return ROUTING_KEY_PREFIX + type.name().toLowerCase(Locale.ROOT).replace('_', '-');
    }

    public String routingKey() {
        return routingKey(type);
    }
}
