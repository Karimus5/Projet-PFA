package ma.emsi.reclamations.notification.domain;

/** Nature d'une notification (le frontend en déduit l'icône). */
public enum NotificationType {
    /** Accusé de réception de la réclamation (client). */
    CLAIM_CREATED,
    /** Réclamation classée, manuellement ou par l'IA (client). */
    CLAIM_CLASSIFIED,
    /** Affectation ou réaffectation (agent affecté, client). */
    CLAIM_ASSIGNED,
    /** Prise en charge par l'agent (client). */
    CLAIM_IN_PROGRESS,
    /** Réclamation résolue (client). */
    CLAIM_RESOLVED,
    /** Clôturée par le client (agent). */
    CLAIM_CLOSED,
    /** Rouverte par le client (agent). */
    CLAIM_REOPENED,
    /** Rejetée (client). */
    CLAIM_REJECTED,
    /** Nouveau commentaire PUBLIC (l'autre partie). */
    NEW_COMMENT
}
