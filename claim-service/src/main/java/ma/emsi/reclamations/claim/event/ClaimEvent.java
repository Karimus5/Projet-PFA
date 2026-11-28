package ma.emsi.reclamations.claim.event;

import java.time.Instant;
import java.util.UUID;
import ma.emsi.reclamations.claim.domain.Claim;
import ma.emsi.reclamations.claim.domain.ClaimStatus;
import ma.emsi.reclamations.claim.security.CurrentUser;
import ma.emsi.reclamations.claim.security.UserRole;

/**
 * Événement métier publié APRÈS validation de la transaction. Ne contient que des identifiants,
 * des statuts et le titre (pas de description, de commentaire ni de pièce jointe).
 *
 * <p>Tous les champs ne quittent pas le service : {@link ClaimEventMessage} fixe ce qui est
 * envoyé au broker (ni catégorie, ni service, ni acteur, ni {@code detail}, qui peut contenir des
 * données du modèle d'IA).
 *
 * @param eventId identifiant unique (UUID), base de l'idempotence côté consommateurs
 */
public record ClaimEvent(
        String eventId,
        ClaimEventType type,
        Long claimId,
        String claimTitle,
        Long clientId,
        ClaimStatus previousStatus,
        ClaimStatus status,
        Long categoryId,
        Long serviceId,
        Long assignedAgentId,
        Long actorId,
        UserRole actorRole,
        Instant occurredAt,
        String detail) {

    public static ClaimEvent of(ClaimEventType type, Claim claim, ClaimStatus previousStatus, CurrentUser actor) {
        return of(type, claim, previousStatus, actor, null);
    }

    /** @param detail information courte et non sensible (ex. « CORRECTED », « confidence=0.92 ») */
    public static ClaimEvent of(ClaimEventType type, Claim claim, ClaimStatus previousStatus, CurrentUser actor,
                                String detail) {
        return new ClaimEvent(UUID.randomUUID().toString(), type, claim.getId(), claim.getTitle(),
                claim.getClientId(), previousStatus, claim.getStatus(),
                claim.getCategory() == null ? null : claim.getCategory().getId(),
                claim.getService() == null ? null : claim.getService().getId(),
                claim.getAssignedAgentId(), actor.id(), actor.role(), Instant.now(), detail);
    }
}
