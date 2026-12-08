package ma.emsi.reclamations.stats.web;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import ma.emsi.reclamations.stats.security.CurrentUser;
import ma.emsi.reclamations.stats.service.Period;
import ma.emsi.reclamations.stats.service.ResyncService;
import ma.emsi.reclamations.stats.service.StatsCsvExporter;
import ma.emsi.reclamations.stats.service.StatsQueryService;
import ma.emsi.reclamations.stats.web.dto.Dtos.AgentsResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.BreakdownResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.OverviewResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.ResyncResponse;
import ma.emsi.reclamations.stats.web.dto.Dtos.TimelineResponse;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Statistiques des réclamations (BF24-BF26), ADMIN seulement : la gateway l'exige
 * (règle /api/stats/**) et chaque méthode le revérifie (403). Filtre de période facultatif
 * {@code from} / {@code to} (AAAA-MM-JJ, bornes incluses, sur la date de création).
 * Les indicateurs du classement IA restent sur GET /api/claims/admin/ai-stats.
 */
@RestController
@RequestMapping("/api/stats")
public class StatsController {

    private final StatsQueryService queries;
    private final StatsCsvExporter exporter;
    private final ResyncService resync;

    public StatsController(StatsQueryService queries, StatsCsvExporter exporter, ResyncService resync) {
        this.queries = queries;
        this.exporter = exporter;
        this.resync = resync;
    }

    /** Total, ouvertes, résolues, clôturées, rejetées, délais moyens, taux de résolution. */
    @GetMapping("/overview")
    OverviewResponse overview(CurrentUser user, @RequestParam(required = false) String from,
                              @RequestParam(required = false) String to) {
        return queries.overview(user, queries.period(from, to));
    }

    /** Répartition par statut, par catégorie et par service. */
    @GetMapping("/breakdown")
    BreakdownResponse breakdown(CurrentUser user, @RequestParam(required = false) String from,
                                @RequestParam(required = false) String to) {
        return queries.breakdown(user, queries.period(from, to));
    }

    /** Créées et résolues par jour (day) ou par semaine (week) ; 30 derniers jours par défaut. */
    @GetMapping("/timeline")
    TimelineResponse timeline(CurrentUser user, @RequestParam(required = false) String from,
                              @RequestParam(required = false) String to,
                              @RequestParam(required = false) String granularity) {
        return queries.timeline(user, queries.period(from, to), granularity);
    }

    /** Par agent actuel : réclamations par statut, charge actuelle, délai moyen de résolution. */
    @GetMapping("/agents")
    AgentsResponse agents(CurrentUser user, @RequestParam(required = false) String from,
                          @RequestParam(required = false) String to) {
        return queries.agents(user, queries.period(from, to));
    }

    /** BF26 — export CSV (sans donnée personnelle). */
    @GetMapping("/export.csv")
    ResponseEntity<byte[]> export(CurrentUser user, @RequestParam(required = false) String from,
                                  @RequestParam(required = false) String to) {
        Period period = queries.period(from, to);
        byte[] body = exporter.export(user, period).getBytes(StandardCharsets.UTF_8);
        String fileName = "statistiques-" + LocalDate.now(queries.zone()) + ".csv";
        return ResponseEntity.ok()
                .contentType(new MediaType("text", "csv", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(fileName).build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .cacheControl(CacheControl.noStore().cachePrivate())
                .body(body);
    }

    /** Remplit / corrige le modèle de lecture depuis claim-service (idempotent). */
    @PostMapping("/admin/resync")
    ResyncResponse resync(CurrentUser user) {
        return resync.resync(user);
    }
}
