package ma.emsi.reclamations.notification.service;

import ma.emsi.reclamations.notification.domain.NotificationType;

/** Notification à créer pour un destinataire, calculée par {@link RecipientResolver}. */
public record PlannedNotification(Long recipientId, NotificationType type, String message) {
}
