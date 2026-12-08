package ma.emsi.reclamations.stats.domain;

import java.util.EnumSet;
import java.util.Set;

/** Statuts de claim-service (même ordre que le cycle de vie). */
public enum ClaimStatus {
    NEW,
    CLASSIFIED,
    ASSIGNED,
    IN_PROGRESS,
    RESOLVED,
    CLOSED,
    REJECTED;

    /** Statuts terminés ou en attente du client : tout le reste est « ouvert ». */
    private static final Set<ClaimStatus> NOT_OPEN = EnumSet.of(RESOLVED, CLOSED, REJECTED);

    /** Réclamation encore à traiter par le service (NEW, CLASSIFIED, ASSIGNED, IN_PROGRESS). */
    public boolean isOpen() {
        return !NOT_OPEN.contains(this);
    }

    /** Résolue : RESOLVED ou CLOSED (une réclamation clôturée a d'abord été résolue). */
    public boolean isResolved() {
        return this == RESOLVED || this == CLOSED;
    }

    /** Charge d'un agent : affectée ou en cours. */
    public boolean isAgentWorkload() {
        return this == ASSIGNED || this == IN_PROGRESS;
    }

    /** null si le nom est inconnu (valeur d'une version plus récente de claim-service). */
    public static ClaimStatus parse(String value) {
        if (value == null) {
            return null;
        }
        try {
            return ClaimStatus.valueOf(value.trim());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }
}
