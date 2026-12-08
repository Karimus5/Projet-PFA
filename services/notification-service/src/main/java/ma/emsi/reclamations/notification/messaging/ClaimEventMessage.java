package ma.emsi.reclamations.notification.messaging;

import java.time.Instant;

/**
 * Événement reçu de claim-service (même JSON que son {@code event.ClaimEventMessage}). Les types,
 * statuts et rôles sont lus comme des chaînes : un type inconnu (ajouté plus tard côté
 * claim-service) est simplement ignoré, au lieu de faire échouer la lecture du message.
 *
 * @param previousStatus statut avant l'action (null à la création ou si le statut ne change pas)
 * @param agentId        agent affecté au moment de l'événement (null sinon)
 * @param actorRole      CLIENT, AGENT, ADMIN ou SYSTEM (classement automatique)
 */
public record ClaimEventMessage(
        String eventId,
        String type,
        Long claimId,
        String claimTitle,
        String previousStatus,
        String status,
        Long clientId,
        Long agentId,
        String actorRole,
        Instant occurredAt) {
}
