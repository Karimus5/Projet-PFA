package ma.emsi.reclamations.notification.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** Notification dans l'application (classe « Notification » du diagramme de classes). */
@Entity
@Table(name = "notifications")
public class Notification {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "recipient_id", nullable = false)
    private Long recipientId;

    @Column(name = "event_id", nullable = false, length = 64)
    private String eventId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 40)
    private NotificationType type;

    @Column(name = "claim_id", nullable = false)
    private Long claimId;

    @Column(name = "claim_status", length = 20)
    private String claimStatus;

    @Column(nullable = false, length = 300)
    private String message;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    @Column(name = "read_at")
    private Instant readAt;

    protected Notification() {
        // requis par JPA
    }

    public Notification(Long recipientId, String eventId, NotificationType type, Long claimId, String claimStatus,
                        String message, Instant createdAt) {
        this.recipientId = recipientId;
        this.eventId = eventId;
        this.type = type;
        this.claimId = claimId;
        this.claimStatus = claimStatus;
        this.message = message;
        this.createdAt = createdAt;
    }

    /** Idempotent : une notification déjà lue garde sa première date de lecture. */
    public void markRead(Instant now) {
        if (readAt == null) {
            readAt = now;
        }
    }

    public boolean isRead() {
        return readAt != null;
    }

    public Long getId() {
        return id;
    }

    public Long getRecipientId() {
        return recipientId;
    }

    public String getEventId() {
        return eventId;
    }

    public NotificationType getType() {
        return type;
    }

    public Long getClaimId() {
        return claimId;
    }

    public String getClaimStatus() {
        return claimStatus;
    }

    public String getMessage() {
        return message;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getReadAt() {
        return readAt;
    }
}
