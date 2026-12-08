package ma.emsi.reclamations.claim.live;

import java.util.Locale;

/**
 * Événement léger du flux en direct : SEULEMENT le type, l'id de la réclamation et, si utile,
 * l'id de l'élément concerné. Jamais de contenu (texte d'un commentaire, catégorie, donnée du
 * modèle d'IA...) : le frontend relit la ressource par les endpoints existants, qui appliquent
 * eux-mêmes les règles de visibilité.
 *
 * @param audience qui peut le recevoir (en plus de la visibilité de la réclamation)
 */
public record LiveUpdate(Type type, Long claimId, Long itemId, Audience audience) {

    /** Nom de l'événement SSE = nom en minuscules avec tirets (COMMENT_ADDED → comment-added). */
    public enum Type {
        /** Commentaire ajouté (itemId = id du commentaire). */
        COMMENT_ADDED,
        /** Statut modifié. */
        STATUS_CHANGED,
        /** Affectation ou réaffectation (service, agent). */
        ASSIGNMENT_CHANGED,
        /** Autres informations : description complétée, classification corrigée ou confirmée. */
        CLAIM_UPDATED,
        /** Pièce jointe ajoutée (itemId = id de la pièce jointe). */
        ATTACHMENT_ADDED;

        public String wireName() {
            return name().toLowerCase(Locale.ROOT).replace('_', '-');
        }
    }

    public enum Audience {
        /** Toute personne qui voit la réclamation (client propriétaire compris). */
        EVERYONE,
        /** Agents et admins seulement : commentaire interne, retour sur une classification IA. */
        STAFF_ONLY
    }

    public static LiveUpdate everyone(Type type, Long claimId, Long itemId) {
        return new LiveUpdate(type, claimId, itemId, Audience.EVERYONE);
    }

    public static LiveUpdate staffOnly(Type type, Long claimId, Long itemId) {
        return new LiveUpdate(type, claimId, itemId, Audience.STAFF_ONLY);
    }
}
