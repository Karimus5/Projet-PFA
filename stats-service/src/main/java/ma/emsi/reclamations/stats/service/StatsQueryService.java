package ma.emsi.reclamations.stats.service;

import java.time.DayOfWeek;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Function;
import java.util.stream.Collectors;
import ma.emsi.reclamations.stats.domain.ClaimStats;
import ma.emsi.reclamations.stats.domain.ClaimStatsRepository;
import ma.emsi.reclamations.stats.domain.ClaimStatus;
import ma.emsi.reclamations.stats.error.ApiException;
import ma.emsi.reclamations.stats.security.CurrentUser;
import ma.emsi.reclamations.stats.web.dto.Dtos.AgentStats;
import ma.emsi.reclamations.stats.web.dto.Dtos.AgentsResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.BreakdownResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.GroupCount;
import ma.emsi.reclamations.stats.web.dto.Dtos.OverviewResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.StatusCount;
import ma.emsi.reclamations.stats.web.dto.Dtos.TimelinePoint;
import ma.emsi.reclamations.stats.web.dto.Dtos.TimelineResponse;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Calculs des statistiques à partir du modèle de lecture (BF24, BF25). ADMIN seulement (la gateway
 * le vérifie aussi). Les lignes de la période sont lues puis agrégées en mémoire : calculs de
 * durées portables (PostgreSQL et H2), adaptés au volume d'un service de réclamations (quelques
 * dizaines de milliers de lignes ; au-delà, passer à des agrégats SQL).
 */
@Service
@Transactional(readOnly = true)
public class StatsQueryService {

    /** Évolution dans le temps : au plus ce nombre de points (sinon 400). */
    public static final int MAX_POINTS = 366;
    /** Période par défaut de l'évolution si aucune borne n'est donnée. */
    public static final int DEFAULT_TIMELINE_DAYS = 30;
    public static final String UNCLASSIFIED = "Non classée";
    public static final String NO_SERVICE = "Non attribué";

    private final ClaimStatsRepository stats;
    private final ZoneId zone;

    public StatsQueryService(ClaimStatsRepository stats, StatsProperties properties) {
        this.stats = stats;
        this.zone = properties.zoneId();
    }

    public ZoneId zone() {
        return zone;
    }

    public Period period(String from, String to) {
        return Period.parse(from, to, zone);
    }

    // --- Vue d'ensemble (BF25) --------------------------------------------------------------------

    public OverviewResponse overview(CurrentUser user, Period period) {
        requireAdmin(user);
        return overviewOf(createdIn(period), period);
    }

    static OverviewResponse overviewOf(List<ClaimStats> rows, Period period) {
        long total = rows.size();
        long open = rows.stream().filter(r -> r.getStatus().isOpen()).count();
        long resolved = count(rows, ClaimStatus.RESOLVED);
        long closed = count(rows, ClaimStatus.CLOSED);
        long rejected = count(rows, ClaimStatus.REJECTED);
        List<Duration> takeCharge = rows.stream().filter(r -> r.getInProgressAt() != null)
                .map(r -> between(r.getCreatedAt(), r.getInProgressAt())).toList();
        List<Duration> resolution = resolutionDurations(rows);
        return new OverviewResponse(period.from(), period.to(), total, open, resolved, closed, rejected,
                averageHours(takeCharge), takeCharge.size(), averageHours(resolution), resolution.size(),
                total == 0 ? null : round((double) (resolved + closed) / total, 4));
    }

    // --- Répartition (BF24) -----------------------------------------------------------------------

    public BreakdownResponse breakdown(CurrentUser user, Period period) {
        requireAdmin(user);
        List<ClaimStats> rows = createdIn(period);
        List<StatusCount> byStatus = new ArrayList<>();
        for (ClaimStatus status : ClaimStatus.values()) {
            byStatus.add(new StatusCount(status.name(), count(rows, status)));
        }
        return new BreakdownResponse(period.from(), period.to(), byStatus,
                groups(rows, ClaimStats::getCategoryId, ClaimStats::getCategoryName, UNCLASSIFIED),
                groups(rows, ClaimStats::getServiceId, ClaimStats::getServiceName, NO_SERVICE));
    }

    /** Regroupe par id (nom le plus récent), tri par nombre décroissant puis nom ; « sans » en dernier. */
    private static List<GroupCount> groups(List<ClaimStats> rows, Function<ClaimStats, Long> id,
                                           Function<ClaimStats, String> name, String noneLabel) {
        Map<Long, List<ClaimStats>> byId = rows.stream()
                .collect(Collectors.groupingBy(r -> id.apply(r) == null ? -1L : id.apply(r), LinkedHashMap::new,
                        Collectors.toList()));
        List<GroupCount> result = new ArrayList<>();
        byId.forEach((key, members) -> {
            if (key == -1L) {
                return;
            }
            String latest = members.stream().max(Comparator.comparing(ClaimStats::getStateAt))
                    .map(name).filter(Objects::nonNull).orElse("#" + key);
            result.add(new GroupCount(key, latest, members.size()));
        });
        result.sort(Comparator.comparingLong(GroupCount::count).reversed().thenComparing(GroupCount::name));
        List<ClaimStats> none = byId.get(-1L);
        if (none != null) {
            result.add(new GroupCount(null, noneLabel, none.size()));
        }
        return result;
    }

    // --- Évolution dans le temps ------------------------------------------------------------------

    public TimelineResponse timeline(CurrentUser user, Period requested, String granularity) {
        requireAdmin(user);
        boolean weekly;
        if (granularity == null || granularity.isBlank() || granularity.equals("day")) {
            weekly = false;
        } else if (granularity.equals("week")) {
            weekly = true;
        } else {
            throw ApiException.badRequest("Granularité invalide : « day » ou « week »");
        }
        LocalDate today = LocalDate.now(zone);
        LocalDate to = requested.to() != null ? requested.to()
                : (requested.from() != null && requested.from().isAfter(today) ? requested.from() : today);
        LocalDate from = requested.from() != null ? requested.from() : to.minusDays(DEFAULT_TIMELINE_DAYS - 1L);
        Period period = new Period(from, to, zone);

        LocalDate first = weekly ? from.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)) : from;
        long points = weekly ? ChronoUnit.WEEKS.between(first, to) + 1 : ChronoUnit.DAYS.between(from, to) + 1;
        if (points > MAX_POINTS) {
            throw ApiException.badRequest("Période trop longue pour l'évolution : " + points + " points (maximum "
                    + MAX_POINTS + ") ; utiliser « week » ou réduire la période");
        }
        Map<LocalDate, long[]> buckets = new LinkedHashMap<>();
        for (LocalDate day = first; !day.isAfter(to); day = weekly ? day.plusWeeks(1) : day.plusDays(1)) {
            buckets.put(day, new long[2]);
        }
        for (ClaimStats row : createdIn(period)) {
            buckets.get(bucketOf(row.getCreatedAt(), weekly))[0]++;
        }
        for (ClaimStats row : resolvedIn(period)) {
            if (row.getStatus().isResolved()) {
                buckets.get(bucketOf(row.getResolvedAt(), weekly))[1]++;
            }
        }
        List<TimelinePoint> result = new ArrayList<>();
        buckets.forEach((start, counts) -> result.add(new TimelinePoint(start, counts[0], counts[1])));
        return new TimelineResponse(from, to, weekly ? "week" : "day", result);
    }

    private LocalDate bucketOf(Instant instant, boolean weekly) {
        LocalDate day = LocalDate.ofInstant(instant, zone);
        return weekly ? day.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)) : day;
    }

    // --- Par agent --------------------------------------------------------------------------------

    public AgentsResponse agents(CurrentUser user, Period period) {
        requireAdmin(user);
        Map<Long, List<ClaimStats>> inPeriod = createdIn(period).stream().filter(r -> r.getAgentId() != null)
                .collect(Collectors.groupingBy(ClaimStats::getAgentId));
        // Charge actuelle : toutes périodes confondues.
        Map<Long, List<ClaimStats>> workload = stats.findAll(withAgentWorkload()).stream()
                .collect(Collectors.groupingBy(ClaimStats::getAgentId));
        List<Long> agentIds = new ArrayList<>(inPeriod.keySet());
        workload.keySet().stream().filter(id -> !inPeriod.containsKey(id)).forEach(agentIds::add);

        List<AgentStats> result = new ArrayList<>();
        for (Long agentId : agentIds) {
            List<ClaimStats> mine = inPeriod.getOrDefault(agentId, List.of());
            List<ClaimStats> open = workload.getOrDefault(agentId, List.of());
            Map<String, Long> byStatus = new LinkedHashMap<>();
            for (ClaimStatus status : ClaimStatus.values()) {
                byStatus.put(status.name(), count(mine, status));
            }
            String name = java.util.stream.Stream.concat(mine.stream(), open.stream())
                    .max(Comparator.comparing(ClaimStats::getStateAt)).map(ClaimStats::getAgentName).orElse(null);
            List<Duration> resolution = resolutionDurations(mine);
            result.add(new AgentStats(agentId, name, mine.size(), byStatus, open.size(), averageHours(resolution),
                    resolution.size()));
        }
        result.sort(Comparator.comparingLong(AgentStats::openNow).reversed()
                .thenComparing(Comparator.comparingLong(AgentStats::assigned).reversed())
                .thenComparing(AgentStats::agentId));
        return new AgentsResponse(period.from(), period.to(), result);
    }

    // --- Lectures ---------------------------------------------------------------------------------

    List<ClaimStats> createdIn(Period period) {
        return stats.findAll(between("createdAt", period));
    }

    private List<ClaimStats> resolvedIn(Period period) {
        return stats.findAll(between("resolvedAt", period));
    }

    private static Specification<ClaimStats> between(String attribute, Period period) {
        Instant start = period.startInclusive();
        Instant end = period.endExclusive();
        return (root, query, cb) -> {
            List<jakarta.persistence.criteria.Predicate> predicates = new ArrayList<>();
            predicates.add(cb.isNotNull(root.get(attribute)));
            if (start != null) {
                predicates.add(cb.greaterThanOrEqualTo(root.get(attribute), start));
            }
            if (end != null) {
                predicates.add(cb.lessThan(root.get(attribute), end));
            }
            return cb.and(predicates.toArray(jakarta.persistence.criteria.Predicate[]::new));
        };
    }

    private static Specification<ClaimStats> withAgentWorkload() {
        return (root, query, cb) -> cb.and(cb.isNotNull(root.get("agentId")),
                root.get("status").in(ClaimStatus.ASSIGNED, ClaimStatus.IN_PROGRESS));
    }

    // --- Calculs ----------------------------------------------------------------------------------

    /** Création → dernière résolution, pour les réclamations actuellement RESOLVED ou CLOSED. */
    static List<Duration> resolutionDurations(List<ClaimStats> rows) {
        return rows.stream().filter(r -> r.getStatus().isResolved() && r.getResolvedAt() != null)
                .map(r -> between(r.getCreatedAt(), r.getResolvedAt())).toList();
    }

    private static Duration between(Instant from, Instant to) {
        Duration duration = Duration.between(from, to);
        return duration.isNegative() ? Duration.ZERO : duration; // horloges légèrement décalées
    }

    static Double averageHours(List<Duration> durations) {
        if (durations.isEmpty()) {
            return null;
        }
        double seconds = durations.stream().mapToLong(Duration::toSeconds).average().orElse(0);
        return round(seconds / 3600.0, 1);
    }

    static double round(double value, int decimals) {
        double factor = Math.pow(10, decimals);
        return Math.round(value * factor) / factor;
    }

    private static long count(List<ClaimStats> rows, ClaimStatus status) {
        return rows.stream().filter(r -> r.getStatus() == status).count();
    }

    static void requireAdmin(CurrentUser user) {
        if (!user.isAdmin()) {
            throw ApiException.forbidden("Accès refusé : statistiques réservées aux administrateurs");
        }
    }
}
