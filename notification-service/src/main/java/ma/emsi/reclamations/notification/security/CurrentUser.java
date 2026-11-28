package ma.emsi.reclamations.notification.security;

/**
 * Appelant de la requête, reconstruit à partir des en-têtes X-User-* posés par la gateway
 * (voir {@link CurrentUserArgumentResolver}). Paramètre injectable dans les contrôleurs.
 */
public record CurrentUser(Long id, UserRole role) {
}
