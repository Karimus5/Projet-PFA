package ma.emsi.reclamations.stats.security;

/**
 * Appelant de la requête, reconstruit à partir des en-têtes X-User-* posés par la gateway
 * (voir {@link CurrentUserArgumentResolver}). Paramètre injectable dans les contrôleurs.
 */
public record CurrentUser(Long id, String email, UserRole role) {

    public boolean isAdmin() {
        return role == UserRole.ADMIN;
    }
}
