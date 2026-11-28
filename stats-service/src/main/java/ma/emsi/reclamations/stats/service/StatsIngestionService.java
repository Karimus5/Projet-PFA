package ma.emsi.reclamations.stats.service;

import java.util.Set;
import ma.emsi.reclamations.stats.domain.ClaimStats;
import ma.emsi.reclamations.stats.domain.ClaimStatsRepository;
import ma.emsi.reclamations.stats.domain.ClaimStatus;
import ma.emsi.reclamations.stats.domain.ProcessedEvent;
import ma.emsi.reclamations.stats.domain.ProcessedEventRepository;
import ma.emsi.reclamations.stats.messaging.ClaimEventMessage;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Applique un événement de claim-service au modèle de lecture, dans UNE transaction :
 * <ol>
 *   <li>idempotence : un eventId déjà traité est ignoré (table processed_events ; une livraison
 *       en double simultanée échoue sur la clé primaire puis est ignorée au nouvel essai) ;</li>
 *   <li>la ligne est créée si besoin (même si l'événement CREATED n'est pas encore arrivé :
 *       date de création portée par chaque événement) ;</li>
 *   <li>l'état est appliqué s'il est au moins aussi récent que celui enregistré ; les dates
 *       d'étape viennent des seuls STATUS_CHANGED (voir {@link ClaimStats}).</li>
 * </ol>
 */
@Service
public class StatsIngestionService {

    /** Types utiles aux statistiques (les autres sont ignorés sans erreur). */
    static final Set<String> HANDLED = Set.of("CREATED", "STATUS_CHANGED", "ASSIGNED", "CLASSIFICATION_CHANGED");

    private static final Logger log = LoggerFactory.getLogger(StatsIngestionService.class);

    private final ClaimStatsRepository stats;
    private final ProcessedEventRepository processed;

    public StatsIngestionService(ClaimStatsRepository stats, ProcessedEventRepository processed) {
        this.stats = stats;
        this.processed = processed;
    }

    /** @return true si l'événement a été appliqué (false : doublon ou type ignoré) */
    @Transactional
    public boolean handle(ClaimEventMessage event) {
        validate(event);
        if (!HANDLED.contains(event.type())) {
            log.debug("Événement {} ignoré (type {})", event.eventId(), event.type());
            return false;
        }
        if (processed.existsById(event.eventId())) {
            log.debug("Événement {} déjà traité", event.eventId());
            return false;
        }
        ClaimStatus status = ClaimStatus.parse(event.status());
        if (status == null) {
            throw new InvalidEventException("Statut inconnu « " + event.status() + " » (événement " + event.eventId() + ")");
        }
        processed.save(new ProcessedEvent(event.eventId(), event.claimId()));

        ClaimStats row = stats.findById(event.claimId()).orElseGet(() -> new ClaimStats(event.claimId(),
                event.claimCreatedAt() != null ? event.claimCreatedAt() : event.occurredAt()));
        if (event.claimCreatedAt() != null) {
            row.setCreatedAt(event.claimCreatedAt());
        } else if ("CREATED".equals(event.type())) {
            row.setCreatedAt(event.occurredAt()); // ancien format (avant l'étape 9a)
        }
        row.applyState(status, event.categoryId(), event.categoryName(), event.serviceId(), event.serviceName(),
                event.agentId(), event.agentName(), event.occurredAt(), ClaimStats.Source.EVENT);
        if ("STATUS_CHANGED".equals(event.type())) {
            row.recordMilestone(status, event.occurredAt());
        }
        stats.save(row);
        return true;
    }

    private static void validate(ClaimEventMessage event) {
        if (event == null || isBlank(event.eventId()) || isBlank(event.type()) || event.claimId() == null
                || event.occurredAt() == null) {
            throw new InvalidEventException("Événement incomplet (eventId, type, claimId et occurredAt obligatoires)");
        }
        if (event.eventId().length() > 64) {
            throw new InvalidEventException("eventId trop long");
        }
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
