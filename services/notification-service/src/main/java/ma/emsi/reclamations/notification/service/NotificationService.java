package ma.emsi.reclamations.notification.service;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import ma.emsi.reclamations.notification.domain.Notification;
import ma.emsi.reclamations.notification.domain.NotificationRepository;
import ma.emsi.reclamations.notification.error.ApiException;
import ma.emsi.reclamations.notification.messaging.ClaimEventMessage;
import ma.emsi.reclamations.notification.security.CurrentUser;
import ma.emsi.reclamations.notification.web.dto.Dtos.MarkAllReadResponse;
import ma.emsi.reclamations.notification.web.dto.Dtos.NotificationResponse;
import ma.emsi.reclamations.notification.web.dto.Dtos.PageResponse;
import ma.emsi.reclamations.notification.web.dto.Dtos.UnreadCountResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Création des notifications à partir des événements (BF10) et API de l'appelant. Toutes les
 * opérations de l'API portent sur les notifications DE L'APPELANT uniquement (id issu de X-User-Id).
 */
@Service
@Transactional
public class NotificationService {

    public static final int MAX_PAGE_SIZE = 50;
    private static final int MAX_EVENT_ID_LENGTH = 64;
    private static final Logger log = LoggerFactory.getLogger(NotificationService.class);
    private static final Sort NEWEST_FIRST = Sort.by(Sort.Order.desc("createdAt"), Sort.Order.desc("id"));

    private final NotificationRepository notifications;

    public NotificationService(NotificationRepository notifications) {
        this.notifications = notifications;
    }

    // --- Consommation des événements -------------------------------------------------------------

    /**
     * Crée les notifications d'un événement. <b>Idempotent</b> : un événement déjà traité (même
     * eventId, livré deux fois par le broker) ne crée rien de plus ; en cas de livraisons
     * simultanées, la contrainte unique (event_id, recipient_id) fait échouer la seconde, qui
     * sera retentée puis ignorée.
     *
     * @return nombre de notifications créées
     * @throws InvalidEventException événement sans identifiant ou sans réclamation
     */
    public int handle(ClaimEventMessage event) {
        if (event == null || event.eventId() == null || event.eventId().isBlank()
                || event.eventId().length() > MAX_EVENT_ID_LENGTH || event.claimId() == null) {
            throw new InvalidEventException("Événement sans identifiant valide ou sans réclamation");
        }
        if (notifications.existsByEventId(event.eventId())) {
            log.info("Événement {} déjà traité : ignoré", event.eventId());
            return 0;
        }
        List<PlannedNotification> planned = RecipientResolver.resolve(event);
        Instant occurredAt = (event.occurredAt() == null ? Instant.now() : event.occurredAt()).truncatedTo(ChronoUnit.MICROS);
        for (PlannedNotification p : planned) {
            notifications.save(new Notification(p.recipientId(), event.eventId(), p.type(), event.claimId(),
                    truncate(event.status(), 20), p.message(), occurredAt));
        }
        log.info("Événement {} ({}, réclamation {}) : {} notification(s)", event.eventId(), event.type(),
                event.claimId(), planned.size());
        return planned.size();
    }

    // --- API de l'appelant -------------------------------------------------------------------------

    /** @param read null = toutes ; true = lues ; false = non lues */
    @Transactional(readOnly = true)
    public PageResponse<NotificationResponse> list(CurrentUser user, Boolean read, int page, int size) {
        if (page < 0) {
            throw ApiException.badRequest("Le numéro de page doit être positif ou nul");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw ApiException.badRequest("La taille de page doit être comprise entre 1 et " + MAX_PAGE_SIZE);
        }
        Pageable pageable = PageRequest.of(page, size, NEWEST_FIRST);
        var result = read == null ? notifications.findByRecipientId(user.id(), pageable)
                : read ? notifications.findByRecipientIdAndReadAtIsNotNull(user.id(), pageable)
                : notifications.findByRecipientIdAndReadAtIsNull(user.id(), pageable);
        return PageResponse.of(result.map(NotificationResponse::of));
    }

    @Transactional(readOnly = true)
    public UnreadCountResponse unreadCount(CurrentUser user) {
        return new UnreadCountResponse(notifications.countByRecipientIdAndReadAtIsNull(user.id()));
    }

    /** 404 si la notification n'existe pas OU appartient à quelqu'un d'autre. Idempotent. */
    public NotificationResponse markRead(CurrentUser user, Long id) {
        Notification notification = notifications.findByIdAndRecipientId(id, user.id())
                .orElseThrow(() -> ApiException.notificationNotFound(id));
        notification.markRead(now());
        notifications.flush();
        return NotificationResponse.of(notification);
    }

    public MarkAllReadResponse markAllRead(CurrentUser user) {
        return new MarkAllReadResponse(notifications.markAllRead(user.id(), now()));
    }

    /** Précision de la base (microseconde) : la réponse est identique à une relecture. */
    private static Instant now() {
        return Instant.now().truncatedTo(ChronoUnit.MICROS);
    }

    private static String truncate(String value, int max) {
        return value == null || value.length() <= max ? value : value.substring(0, max);
    }
}
