package ma.emsi.reclamations.claim.live;

import java.time.Instant;
import ma.emsi.reclamations.claim.access.ClaimAccess;
import ma.emsi.reclamations.claim.error.ApiException;
import ma.emsi.reclamations.claim.security.CurrentUser;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Flux SSE des changements d'une réclamation (étape R) : {@code GET /api/claims/{id}/stream}.
 * Mêmes règles d'accès que le détail : réclamation non visible → 404 (jamais 403), en-têtes
 * X-User-* absents → 401. Les événements ne portent que type + ids ({@link LiveUpdate}).
 */
@RestController
@RequestMapping("/api/claims")
public class ClaimStreamController {

    /** Posé par la gateway : expiration du jeton (secondes depuis l'époque Unix). */
    public static final String TOKEN_EXPIRES_HEADER = "X-Token-Expires-At";

    private final ClaimAccess access;
    private final ClaimStreamRegistry registry;

    public ClaimStreamController(ClaimAccess access, ClaimStreamRegistry registry) {
        this.access = access;
        this.registry = registry;
    }

    @GetMapping(path = "/{id:\\d+}/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    @Transactional(readOnly = true)
    public ResponseEntity<SseEmitter> stream(CurrentUser user, @PathVariable Long id,
                                             @RequestHeader(name = TOKEN_EXPIRES_HEADER, required = false) String expiresAt) {
        Instant tokenExpiresAt = parseEpochSeconds(expiresAt);
        // La gateway tolère 60 s de décalage d'horloge après l'expiration : un flux ouvert dans
        // cette minute se fermerait aussitôt, en boucle. Réponse nette à la place : 401 (même
        // message que la gateway) → le frontend déconnecte (« session expirée »).
        if (tokenExpiresAt != null && !tokenExpiresAt.isAfter(Instant.now())) {
            throw ApiException.unauthorized("Jeton invalide ou expiré");
        }
        access.loadVisible(id, user); // 404 si non visible, comme GET /api/claims/{id}
        SseEmitter emitter = registry.open(user, id, tokenExpiresAt);
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                // Aucun proxy ne doit mettre le flux en mémoire tampon.
                .header("X-Accel-Buffering", "no")
                .contentType(MediaType.TEXT_EVENT_STREAM)
                .body(emitter);
    }

    static Instant parseEpochSeconds(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        try {
            return Instant.ofEpochSecond(Long.parseLong(value.trim()));
        } catch (NumberFormatException | java.time.DateTimeException e) {
            return null; // en-tête invalide : seule la durée maximale s'applique
        }
    }
}
