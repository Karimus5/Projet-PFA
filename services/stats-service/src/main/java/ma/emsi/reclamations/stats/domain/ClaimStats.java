package ma.emsi.reclamations.stats.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Objects;

/**
 * Modèle de lecture : une ligne par réclamation (table claim_stats).
 *
 * <p>Règles d'ordre (événements livrés en retard ou dans le désordre) :
 * <ul>
 *   <li>l'ÉTAT (statut, catégorie, service, agent) n'est remplacé que par un état au moins aussi
 *       récent ({@link #applyState}, comparaison avec {@code stateAt}) : chaque événement de
 *       claim-service porte l'état COMPLET de la réclamation à sa date ;</li>
 *   <li>les DATES D'ÉTAPE se cumulent quel que soit l'ordre d'arrivée ({@link #recordMilestone}) :
 *       prise en charge = la plus ANCIENNE (premier IN_PROGRESS), résolution / clôture / rejet =
 *       la plus RÉCENTE (réouverture puis nouvelle résolution).</li>
 * </ul>
 * Dates tronquées à la microseconde (précision de PostgreSQL) : comparaisons stables après relecture.
 */
@Entity
@Table(name = "claim_stats")
public class ClaimStats {

    public enum Source { EVENT, RESYNC }

    @Id
    @Column(name = "claim_id")
    private Long claimId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private ClaimStatus status;

    @Column(name = "category_id")
    private Long categoryId;

    @Column(name = "category_name", length = 100)
    private String categoryName;

    @Column(name = "service_id")
    private Long serviceId;

    @Column(name = "service_name", length = 100)
    private String serviceName;

    @Column(name = "agent_id")
    private Long agentId;

    @Column(name = "agent_name", length = 100)
    private String agentName;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "in_progress_at")
    private Instant inProgressAt;

    @Column(name = "resolved_at")
    private Instant resolvedAt;

    @Column(name = "closed_at")
    private Instant closedAt;

    @Column(name = "rejected_at")
    private Instant rejectedAt;

    @Column(name = "state_at", nullable = false)
    private Instant stateAt;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private Source source;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Version
    private long version;

    protected ClaimStats() {
    }

    /** Nouvelle ligne : l'état sera posé par le premier {@link #applyState}. */
    public ClaimStats(Long claimId, Instant createdAt) {
        this.claimId = claimId;
        this.createdAt = micros(createdAt);
        this.status = ClaimStatus.NEW;
        this.stateAt = Instant.EPOCH;
        this.source = Source.EVENT;
    }

    public static Instant micros(Instant value) {
        return value == null ? null : value.truncatedTo(ChronoUnit.MICROS);
    }

    /**
     * Remplace l'état si {@code at} est au moins aussi récent que l'état enregistré.
     *
     * @return true si l'état a été appliqué
     */
    public boolean applyState(ClaimStatus newStatus, Long newCategoryId, String newCategoryName, Long newServiceId,
                              String newServiceName, Long newAgentId, String newAgentName, Instant at, Source from) {
        Instant when = micros(at);
        if (when.isBefore(stateAt)) {
            return false; // événement plus ancien que l'état connu : ignoré pour l'état
        }
        boolean changed = status != newStatus || !Objects.equals(categoryId, newCategoryId)
                || !Objects.equals(categoryName, newCategoryName) || !Objects.equals(serviceId, newServiceId)
                || !Objects.equals(serviceName, newServiceName) || !Objects.equals(agentId, newAgentId)
                || !Objects.equals(agentName, newAgentName);
        status = newStatus;
        categoryId = newCategoryId;
        categoryName = truncate(newCategoryName);
        serviceId = newServiceId;
        serviceName = truncate(newServiceName);
        agentId = newAgentId;
        agentName = newAgentId == null ? null : truncate(newAgentName);
        stateAt = when;
        source = from;
        return changed;
    }

    /**
     * Enregistre le passage à un statut à une date donnée (peu importe l'ordre d'arrivée).
     *
     * @return true si une date d'étape a changé
     */
    public boolean recordMilestone(ClaimStatus reached, Instant at) {
        Instant when = micros(at);
        if (reached == null || when == null) {
            return false;
        }
        return switch (reached) {
            case IN_PROGRESS -> {
                boolean earlier = inProgressAt == null || when.isBefore(inProgressAt);
                if (earlier) {
                    inProgressAt = when;
                }
                yield earlier;
            }
            case RESOLVED -> {
                boolean later = resolvedAt == null || when.isAfter(resolvedAt);
                if (later) {
                    resolvedAt = when;
                }
                yield later;
            }
            case CLOSED -> {
                boolean later = closedAt == null || when.isAfter(closedAt);
                if (later) {
                    closedAt = when;
                }
                yield later;
            }
            case REJECTED -> {
                boolean later = rejectedAt == null || when.isAfter(rejectedAt);
                if (later) {
                    rejectedAt = when;
                }
                yield later;
            }
            default -> false; // NEW, CLASSIFIED, ASSIGNED : pas d'étape mesurée
        };
    }

    /** Date de création connue (événement enrichi ou instantané) : elle fait foi. */
    public boolean setCreatedAt(Instant value) {
        Instant when = micros(value);
        if (when == null || when.equals(createdAt)) {
            return false;
        }
        createdAt = when;
        return true;
    }

    private static String truncate(String value) {
        return value == null || value.length() <= 100 ? value : value.substring(0, 99) + "…";
    }

    @PrePersist
    @PreUpdate
    void touch() {
        updatedAt = micros(Instant.now());
    }

    public Long getClaimId() {
        return claimId;
    }

    public ClaimStatus getStatus() {
        return status;
    }

    public Long getCategoryId() {
        return categoryId;
    }

    public String getCategoryName() {
        return categoryName;
    }

    public Long getServiceId() {
        return serviceId;
    }

    public String getServiceName() {
        return serviceName;
    }

    public Long getAgentId() {
        return agentId;
    }

    public String getAgentName() {
        return agentName;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getInProgressAt() {
        return inProgressAt;
    }

    public Instant getResolvedAt() {
        return resolvedAt;
    }

    public Instant getClosedAt() {
        return closedAt;
    }

    public Instant getRejectedAt() {
        return rejectedAt;
    }

    public Instant getStateAt() {
        return stateAt;
    }

    public Source getSource() {
        return source;
    }
}
