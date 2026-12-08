package ma.emsi.reclamations.notification.web;

import ma.emsi.reclamations.notification.security.CurrentUser;
import ma.emsi.reclamations.notification.service.NotificationService;
import ma.emsi.reclamations.notification.web.dto.Dtos.MarkAllReadResponse;
import ma.emsi.reclamations.notification.web.dto.Dtos.NotificationResponse;
import ma.emsi.reclamations.notification.web.dto.Dtos.PageResponse;
import ma.emsi.reclamations.notification.web.dto.Dtos.UnreadCountResponse;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Notifications de l'appelant (tous les rôles). L'identité vient UNIQUEMENT des en-têtes X-User-*
 * de la gateway ({@link CurrentUser}) : aucun paramètre ne permet de lire celles d'un autre.
 */
@RestController
@RequestMapping("/api/notifications")
public class NotificationController {

    private final NotificationService service;

    public NotificationController(NotificationService service) {
        this.service = service;
    }

    /**
     * Les plus récentes d'abord. {@code read} : absent = toutes, false = non lues, true = lues.
     * {@code size} entre 1 et 50 (400 sinon).
     */
    @GetMapping
    public PageResponse<NotificationResponse> list(CurrentUser user,
                                                   @RequestParam(required = false) Boolean read,
                                                   @RequestParam(defaultValue = "0") int page,
                                                   @RequestParam(defaultValue = "10") int size) {
        return service.list(user, read, page, size);
    }

    @GetMapping("/unread-count")
    public UnreadCountResponse unreadCount(CurrentUser user) {
        return service.unreadCount(user);
    }

    @PatchMapping("/{id:\\d+}/read")
    public NotificationResponse markRead(CurrentUser user, @PathVariable Long id) {
        return service.markRead(user, id);
    }

    @PatchMapping("/read-all")
    public MarkAllReadResponse markAllRead(CurrentUser user) {
        return service.markAllRead(user);
    }
}
