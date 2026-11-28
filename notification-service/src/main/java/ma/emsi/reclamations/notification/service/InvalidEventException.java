package ma.emsi.reclamations.notification.service;

/** Événement inexploitable (identifiant ou réclamation manquant) : envoyé en dead letter. */
public class InvalidEventException extends RuntimeException {

    public InvalidEventException(String message) {
        super(message);
    }
}
