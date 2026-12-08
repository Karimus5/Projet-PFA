package ma.emsi.reclamations.stats.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.temporal.ChronoUnit;

/** Événement déjà appliqué (idempotence : une livraison en double ne compte pas deux fois). */
@Entity
@Table(name = "processed_events")
public class ProcessedEvent {

    @Id
    @Column(name = "event_id", length = 64)
    private String eventId;

    @Column(name = "claim_id", nullable = false)
    private Long claimId;

    @Column(name = "processed_at", nullable = false)
    private Instant processedAt;

    protected ProcessedEvent() {
    }

    public ProcessedEvent(String eventId, Long claimId) {
        this.eventId = eventId;
        this.claimId = claimId;
        this.processedAt = Instant.now().truncatedTo(ChronoUnit.MICROS);
    }

    public String getEventId() {
        return eventId;
    }
}
