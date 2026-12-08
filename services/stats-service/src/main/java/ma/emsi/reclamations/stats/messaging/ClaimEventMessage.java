package ma.emsi.reclamations.stats.messaging;

import java.time.Instant;

/**
 * Événement de claim-service vu par stats-service (contrat JSON : ClaimEventMessage de
 * claim-service). Type et statuts en String : une valeur inconnue (nouvelle version de
 * claim-service) est traitée par le service sans faire échouer la désérialisation. Les champs
 * non utilisés (titre, client, rôle de l'auteur) ne sont PAS lus : rien de personnel n'est stocké.
 *
 * @param occurredAt     date de l'événement : base de l'ordre (événements livrés dans le désordre)
 * @param claimCreatedAt date de création de la réclamation (ajoutée à l'étape 9a)
 */
public record ClaimEventMessage(
        String eventId,
        String type,
        Long claimId,
        String previousStatus,
        String status,
        Long categoryId,
        String categoryName,
        Long serviceId,
        String serviceName,
        Long agentId,
        String agentName,
        Instant occurredAt,
        Instant claimCreatedAt) {
}
