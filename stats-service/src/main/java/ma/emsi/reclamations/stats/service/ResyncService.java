package ma.emsi.reclamations.stats.service;

import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import ma.emsi.reclamations.stats.domain.ClaimStats;
import ma.emsi.reclamations.stats.domain.ClaimStatsRepository;
import ma.emsi.reclamations.stats.domain.ClaimStatus;
import ma.emsi.reclamations.stats.error.ApiException;
import ma.emsi.reclamations.stats.security.CurrentUser;
import ma.emsi.reclamations.stats.web.dto.Dtos.ResyncResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

/**
 * Resynchronisation du modèle de lecture depuis l'état actuel de claim-service (ADMIN) : remplit
 * les réclamations antérieures à stats-service et corrige les écarts dus à des événements perdus
 * (broker arrêté…).
 *
 * <p>Parcourt GET /api/claims/admin/stats-snapshot page par page (tri par id) en relayant
 * l'identité de l'admin (X-User-*) : claim-service revérifie le rôle. Chaque réclamation est
 * fusionnée dans sa propre transaction avec les MÊMES règles que les événements : l'état de
 * l'instantané (daté de la dernière modification de la réclamation) ne remplace qu'un état plus
 * ancien ; les dates d'étape se cumulent (première prise en charge, dernière résolution).
 * Idempotente : la relancer ne change rien si tout est à jour. Une seule à la fois (409).
 *
 * <p>Limite : une modification faite PENDANT la lecture d'une page peut être prise dans le mauvais
 * ordre (l'événement correspondant arrive juste avant ou après) ; relancer la resynchronisation
 * suffit à corriger.
 */
@Service
public class ResyncService {

    private static final Logger log = LoggerFactory.getLogger(ResyncService.class);
    private static final int MAX_ATTEMPTS = 3;

    private final ClaimSnapshotClient client;
    private final ClaimStatsRepository stats;
    private final TransactionTemplate transaction;
    private final int pageSize;
    private final AtomicBoolean running = new AtomicBoolean();

    public ResyncService(ClaimSnapshotClient client, ClaimStatsRepository stats, PlatformTransactionManager transactions,
                         StatsProperties properties) {
        this.client = client;
        this.stats = stats;
        this.transaction = new TransactionTemplate(transactions);
        this.pageSize = properties.resync().pageSize();
    }

    /** Instantané d'une réclamation (contrat : StatsSnapshotService.ClaimSnapshot de claim-service). */
    public record ClaimSnapshot(Long claimId, String status, Long categoryId, String categoryName, Long serviceId,
                                String serviceName, Long agentId, String agentName, Instant createdAt,
                                Instant inProgressAt, Instant resolvedAt, Instant closedAt, Instant rejectedAt,
                                Instant statusChangedAt, Instant updatedAt) {
    }

    public record SnapshotPage(List<ClaimSnapshot> content, int page, int size, long totalElements, int totalPages,
                               Instant readAt) {
    }

    /** Accès à claim-service (séparé pour être remplacé en test). */
    public interface ClaimSnapshotClient {
        SnapshotPage page(CurrentUser admin, int page, int size);
    }

    private enum Outcome { CREATED, UPDATED, UNCHANGED }

    public ResyncResponse resync(CurrentUser user) {
        StatsQueryService.requireAdmin(user);
        if (!running.compareAndSet(false, true)) {
            throw new ApiException(org.springframework.http.HttpStatus.CONFLICT, "Une resynchronisation est déjà en cours");
        }
        long start = System.nanoTime();
        long claims = 0;
        long created = 0;
        long updated = 0;
        long unchanged = 0;
        int pages = 0;
        try {
            int page = 0;
            int totalPages;
            do {
                SnapshotPage result = fetch(user, page, claims);
                pages++;
                for (ClaimSnapshot snapshot : result.content()) {
                    switch (merge(snapshot)) {
                        case CREATED -> created++;
                        case UPDATED -> updated++;
                        case UNCHANGED -> unchanged++;
                    }
                    claims++;
                }
                totalPages = result.totalPages();
                page++;
            } while (page < totalPages);
        } finally {
            running.set(false);
        }
        long durationMs = (System.nanoTime() - start) / 1_000_000;
        log.info("Resynchronisation : {} réclamations lues ({} créées, {} corrigées, {} à jour), {} page(s), {} ms",
                claims, created, updated, unchanged, pages, durationMs);
        return new ResyncResponse(claims, created, updated, unchanged, pages, durationMs);
    }

    private SnapshotPage fetch(CurrentUser user, int page, long alreadyRead) {
        try {
            SnapshotPage result = client.page(user, page, pageSize);
            if (result == null || result.content() == null) {
                throw ApiException.badGateway("Réponse vide de claim-service");
            }
            return result;
        } catch (RestClientResponseException e) {
            throw ApiException.badGateway("claim-service a refusé la lecture (HTTP " + e.getStatusCode().value()
                    + ") : resynchronisation interrompue après " + alreadyRead + " réclamation(s), relancez-la");
        } catch (RestClientException | IllegalStateException e) {
            throw ApiException.badGateway("claim-service indisponible : resynchronisation interrompue après "
                    + alreadyRead + " réclamation(s), relancez-la");
        }
    }

    /** Fusion d'une réclamation, avec nouvel essai si un événement l'a modifiée en même temps. */
    private Outcome merge(ClaimSnapshot snapshot) {
        ClaimStatus status = ClaimStatus.parse(snapshot.status());
        if (snapshot.claimId() == null || status == null || snapshot.createdAt() == null) {
            log.warn("Instantané ignoré (incomplet ou statut inconnu) : réclamation {}", snapshot.claimId());
            return Outcome.UNCHANGED;
        }
        for (int attempt = 1; ; attempt++) {
            try {
                return transaction.execute(tx -> apply(snapshot, status));
            } catch (OptimisticLockingFailureException | DataIntegrityViolationException e) {
                if (attempt >= MAX_ATTEMPTS) {
                    throw e;
                }
            }
        }
    }

    private Outcome apply(ClaimSnapshot snapshot, ClaimStatus status) {
        ClaimStats existing = stats.findById(snapshot.claimId()).orElse(null);
        boolean isNew = existing == null;
        ClaimStats row = isNew ? new ClaimStats(snapshot.claimId(), snapshot.createdAt()) : existing;
        Instant stateAt = latest(snapshot.statusChangedAt(), snapshot.updatedAt(), snapshot.createdAt());
        boolean changed = row.setCreatedAt(snapshot.createdAt());
        changed |= row.applyState(status, snapshot.categoryId(), snapshot.categoryName(), snapshot.serviceId(),
                snapshot.serviceName(), snapshot.agentId(), snapshot.agentName(), stateAt, ClaimStats.Source.RESYNC);
        changed |= row.recordMilestone(ClaimStatus.IN_PROGRESS, snapshot.inProgressAt());
        changed |= row.recordMilestone(ClaimStatus.RESOLVED, snapshot.resolvedAt());
        changed |= row.recordMilestone(ClaimStatus.CLOSED, snapshot.closedAt());
        changed |= row.recordMilestone(ClaimStatus.REJECTED, snapshot.rejectedAt());
        if (isNew || changed) {
            stats.saveAndFlush(row);
        }
        return isNew ? Outcome.CREATED : changed ? Outcome.UPDATED : Outcome.UNCHANGED;
    }

    private static Instant latest(Instant... values) {
        Instant result = null;
        for (Instant value : values) {
            if (value != null && (result == null || value.isAfter(result))) {
                result = value;
            }
        }
        return result;
    }

    /** Implémentation par HTTP (Eureka : http://claim-service), identité de l'admin relayée. */
    public static ClaimSnapshotClient http(RestClient restClient) {
        return (admin, page, size) -> restClient.get()
                .uri(uri -> uri.path("/api/claims/admin/stats-snapshot")
                        .queryParam("page", page).queryParam("size", size).build())
                .header("X-User-Id", String.valueOf(admin.id()))
                .header("X-User-Email", admin.email() == null ? "" : admin.email())
                .header("X-User-Role", admin.role().name())
                .retrieve()
                .body(SnapshotPage.class);
    }
}
