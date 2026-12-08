package ma.emsi.reclamations.claim.service;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import ma.emsi.reclamations.claim.domain.Claim;
import ma.emsi.reclamations.claim.domain.ClaimRepository;
import ma.emsi.reclamations.claim.domain.ClaimStatus;
import ma.emsi.reclamations.claim.domain.StatusHistory;
import ma.emsi.reclamations.claim.domain.StatusHistoryRepository;
import ma.emsi.reclamations.claim.error.ApiException;
import ma.emsi.reclamations.claim.security.CurrentUser;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Instantané des réclamations pour la resynchronisation de stats-service (étape 9a, ADMIN) :
 * état courant + dates des étapes tirées de l'historique des statuts. Aucune donnée personnelle
 * (ni client, ni e-mail, ni titre, ni description), aucun commentaire, aucune donnée du modèle d'IA.
 */
@Service
@Transactional(readOnly = true)
public class StatsSnapshotService {

    public static final int MAX_PAGE_SIZE = 500;

    private final ClaimRepository claims;
    private final StatusHistoryRepository history;

    public StatsSnapshotService(ClaimRepository claims, StatusHistoryRepository history) {
        this.claims = claims;
        this.history = history;
    }

    /**
     * @param inProgressAt    PREMIER passage à IN_PROGRESS (prise en charge)
     * @param resolvedAt      DERNIER passage à RESOLVED (une réouverture puis une nouvelle résolution le déplace)
     * @param closedAt        dernier passage à CLOSED
     * @param rejectedAt      dernier passage à REJECTED
     * @param statusChangedAt dernier changement de statut (historique)
     * @param updatedAt       dernière modification de la réclamation (affectation, classification…)
     */
    public record ClaimSnapshot(
            Long claimId,
            ClaimStatus status,
            Long categoryId,
            String categoryName,
            Long serviceId,
            String serviceName,
            Long agentId,
            String agentName,
            Instant createdAt,
            Instant inProgressAt,
            Instant resolvedAt,
            Instant closedAt,
            Instant rejectedAt,
            Instant statusChangedAt,
            Instant updatedAt) {
    }

    /** Même forme que les autres listes paginées ; {@code readAt} = heure de lecture de la page. */
    public record SnapshotPage(List<ClaimSnapshot> content, int page, int size, long totalElements,
                               int totalPages, Instant readAt) {
    }

    public SnapshotPage page(CurrentUser user, int page, int size) {
        if (!user.isAdmin()) {
            throw ApiException.forbidden("Réservé aux administrateurs");
        }
        if (page < 0 || size < 1 || size > MAX_PAGE_SIZE) {
            throw ApiException.badRequest("Pagination invalide : page ≥ 0 et 1 ≤ size ≤ " + MAX_PAGE_SIZE);
        }
        Instant readAt = Instant.now();
        Page<Claim> result = claims.findAll(PageRequest.of(page, size, Sort.by("id")));
        List<Long> ids = result.getContent().stream().map(Claim::getId).toList();
        Map<Long, Milestones> milestones = new HashMap<>();
        if (!ids.isEmpty()) {
            for (StatusHistory entry : history.findByClaimIdInOrderByChangedAtAscIdAsc(ids)) {
                milestones.computeIfAbsent(entry.idOfClaim(), id -> new Milestones()).add(entry);
            }
        }
        List<ClaimSnapshot> content = result.getContent().stream().map(claim -> {
            Milestones m = milestones.getOrDefault(claim.getId(), new Milestones());
            return new ClaimSnapshot(claim.getId(), claim.getStatus(),
                    claim.getCategory() == null ? null : claim.getCategory().getId(),
                    claim.getCategory() == null ? null : claim.getCategory().getName(),
                    claim.getService() == null ? null : claim.getService().getId(),
                    claim.getService() == null ? null : claim.getService().getName(),
                    claim.getAssignedAgentId(),
                    claim.getAssignedAgentId() == null ? null : claim.getAssignedAgentName(),
                    claim.getCreatedAt(), m.inProgressAt, m.resolvedAt, m.closedAt, m.rejectedAt,
                    m.lastChangeAt == null ? claim.getCreatedAt() : m.lastChangeAt, claim.getUpdatedAt());
        }).toList();
        return new SnapshotPage(content, result.getNumber(), result.getSize(), result.getTotalElements(),
                result.getTotalPages(), readAt);
    }

    /** Dates des étapes, l'historique étant parcouru dans l'ordre chronologique. */
    private static final class Milestones {
        Instant inProgressAt;
        Instant resolvedAt;
        Instant closedAt;
        Instant rejectedAt;
        Instant lastChangeAt;

        void add(StatusHistory entry) {
            Instant at = entry.getChangedAt();
            lastChangeAt = at;
            switch (entry.getNewStatus()) {
                case IN_PROGRESS -> {
                    if (inProgressAt == null) {
                        inProgressAt = at;
                    }
                }
                case RESOLVED -> resolvedAt = at;
                case CLOSED -> closedAt = at;
                case REJECTED -> rejectedAt = at;
                default -> {
                    // NEW, CLASSIFIED, ASSIGNED : pas d'étape mesurée
                }
            }
        }
    }
}
