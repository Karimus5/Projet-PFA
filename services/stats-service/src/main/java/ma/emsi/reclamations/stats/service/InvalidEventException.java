package ma.emsi.reclamations.stats.service;

/** Événement inexploitable (champ obligatoire absent, statut inconnu) : dead letter sans nouvel essai. */
public class InvalidEventException extends RuntimeException {

    public InvalidEventException(String message) {
        super(message);
    }
}
