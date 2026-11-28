package ma.emsi.reclamations.notification.web.dto;

import java.time.Instant;
import java.util.List;
import ma.emsi.reclamations.notification.domain.Notification;
import ma.emsi.reclamations.notification.domain.NotificationType;
import org.springframework.data.domain.Page;

/** Corps JSON de l'API /api/notifications (contrat avec le frontend). */
public final class Dtos {

    private Dtos() {
    }

    /**
     * @param claimStatus statut de la réclamation juste après l'événement (null si inconnu)
     * @param createdAt   date de l'événement
     * @param readAt      date de lecture (null si non lue)
     */
    public record NotificationResponse(
            Long id,
            NotificationType type,
            String message,
            Long claimId,
            String claimStatus,
            boolean read,
            Instant createdAt,
            Instant readAt) {

        public static NotificationResponse of(Notification n) {
            return new NotificationResponse(n.getId(), n.getType(), n.getMessage(), n.getClaimId(),
                    n.getClaimStatus(), n.isRead(), n.getCreatedAt(), n.getReadAt());
        }
    }

    public record UnreadCountResponse(long count) {
    }

    /** @param updated nombre de notifications passées de « non lue » à « lue » */
    public record MarkAllReadResponse(int updated) {
    }

    /** Même forme que les listes paginées de claim-service. */
    public record PageResponse<T>(
            List<T> content,
            int page,
            int size,
            long totalElements,
            int totalPages) {

        public static <T> PageResponse<T> of(Page<T> page) {
            return new PageResponse<>(page.getContent(), page.getNumber(), page.getSize(),
                    page.getTotalElements(), page.getTotalPages());
        }
    }
}
