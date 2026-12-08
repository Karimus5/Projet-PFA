package ma.emsi.reclamations.stats.security;

/** Rôles définis par auth-service, transmis par la gateway dans X-User-Role. */
public enum UserRole {
    CLIENT,
    AGENT,
    ADMIN
}
