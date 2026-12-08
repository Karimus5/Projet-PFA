package ma.emsi.reclamations.stats.web.dto;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/**
 * Corps JSON de l'API /api/stats (contrat avec le futur frontend, étape 9b). Les périodes sont
 * renvoyées telles qu'appliquées (null = sans borne). Délais en HEURES (une décimale) ; null s'il
 * n'y a aucune réclamation mesurable (jamais de division par zéro).
 */
public final class Dtos {

    private Dtos() {
    }

    /**
     * @param open                   à traiter : NEW, CLASSIFIED, ASSIGNED, IN_PROGRESS
     * @param resolved               au statut RESOLVED (en attente de clôture par le client)
     * @param averageTakeChargeHours création → premier passage « En cours » (prise en charge)
     * @param takeChargeSample       réclamations prises en compte dans ce délai
     * @param averageResolutionHours création → dernière résolution, réclamations RESOLVED ou CLOSED
     * @param resolutionRate         (résolues + clôturées) / total, entre 0 et 1
     */
    public record OverviewResponse(
            LocalDate from,
            LocalDate to,
            long total,
            long open,
            long resolved,
            long closed,
            long rejected,
            Double averageTakeChargeHours,
            long takeChargeSample,
            Double averageResolutionHours,
            long resolutionSample,
            Double resolutionRate) {
    }

    public record StatusCount(String status, long count) {
    }

    /** @param id null = « Non classée » / « Non attribué » (aucune catégorie / aucun service) */
    public record GroupCount(Long id, String name, long count) {
    }

    /** Répartition (BF24) : par statut (tous les statuts, même à 0), par catégorie, par service. */
    public record BreakdownResponse(
            LocalDate from,
            LocalDate to,
            List<StatusCount> byStatus,
            List<GroupCount> byCategory,
            List<GroupCount> byService) {
    }

    /** @param start premier jour du point (lundi pour une semaine) */
    public record TimelinePoint(LocalDate start, long created, long resolved) {
    }

    public record TimelineResponse(LocalDate from, LocalDate to, String granularity, List<TimelinePoint> points) {
    }

    /**
     * Réclamations détenues MAINTENANT par l'agent (une réaffectation déplace la réclamation).
     *
     * @param assigned               réclamations de la période dont il est l'agent actuel
     * @param byStatus               les mêmes, par statut
     * @param openNow                charge actuelle : ASSIGNED + IN_PROGRESS, toutes périodes confondues
     * @param averageResolutionHours création → résolution, ses réclamations RESOLVED ou CLOSED de la période
     */
    public record AgentStats(
            Long agentId,
            String agentName,
            long assigned,
            Map<String, Long> byStatus,
            long openNow,
            Double averageResolutionHours,
            long resolutionSample) {
    }

    public record AgentsResponse(LocalDate from, LocalDate to, List<AgentStats> agents) {
    }

    /**
     * @param claims    réclamations lues dans claim-service
     * @param created   lignes créées (réclamations inconnues du modèle de lecture)
     * @param updated   lignes corrigées (état ou dates d'étape différents)
     * @param unchanged lignes déjà à jour
     */
    public record ResyncResponse(long claims, long created, long updated, long unchanged, int pages, long durationMs) {
    }
}
