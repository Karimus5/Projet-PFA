package ma.emsi.reclamations.claim.web;

import ma.emsi.reclamations.claim.security.CurrentUser;
import ma.emsi.reclamations.claim.service.StatsSnapshotService;
import ma.emsi.reclamations.claim.service.StatsSnapshotService.SnapshotPage;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Lecture paginée de l'état des réclamations pour la resynchronisation de stats-service
 * (étape 9a). Sous /api/claims/admin/** : rôle ADMIN exigé par la gateway ET par le service.
 * stats-service l'appelle directement (Eureka) en relayant l'identité de l'admin qui a lancé
 * la resynchronisation. Triée par id ; page de 1 à 500 (200 par défaut).
 */
@RestController
public class StatsSnapshotController {

    private final StatsSnapshotService snapshots;

    public StatsSnapshotController(StatsSnapshotService snapshots) {
        this.snapshots = snapshots;
    }

    @GetMapping("/api/claims/admin/stats-snapshot")
    SnapshotPage snapshot(CurrentUser user,
                          @RequestParam(defaultValue = "0") int page,
                          @RequestParam(defaultValue = "200") int size) {
        return snapshots.page(user, page, size);
    }
}
