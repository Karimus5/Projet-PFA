package ma.emsi.reclamations.notification.service;

import java.util.ArrayList;
import java.util.List;
import ma.emsi.reclamations.notification.domain.NotificationType;
import ma.emsi.reclamations.notification.messaging.ClaimEventMessage;

/**
 * Qui notifier, et avec quel texte, pour chaque événement (logique pure, sans base ni broker).
 *
 * <table>
 *   <caption>Destinataires</caption>
 *   <tr><th>Événement</th><th>Destinataires</th></tr>
 *   <tr><td>CREATED</td><td>client (accusé de réception)</td></tr>
 *   <tr><td>STATUS_CHANGED → CLASSIFIED</td><td>client (classement manuel ou IA appliqué)</td></tr>
 *   <tr><td>ASSIGNED</td><td>agent affecté (s'il y en a un) et client</td></tr>
 *   <tr><td>STATUS_CHANGED par un agent / admin (prise en charge, résolution, rejet)</td><td>client</td></tr>
 *   <tr><td>STATUS_CHANGED par le client (clôture, réouverture)</td><td>agent affecté</td></tr>
 *   <tr><td>PUBLIC_COMMENT_ADDED</td><td>l'autre partie : agent affecté si le client écrit, client sinon</td></tr>
 * </table>
 *
 * <p>Rien pour les autres types (correction de classification, retour sur l'IA, AUTO_CLASSIFIED,
 * déjà couvert par son STATUS_CHANGED), ni pour STATUS_CHANGED → ASSIGNED (couvert par ASSIGNED).
 * Un commentaire interne ou un classement IA non appliqué ne produit aucun événement côté
 * claim-service. L'auteur d'une action n'est jamais notifié de sa propre action, sauf l'accusé de
 * réception de la création.
 *
 * <p>Les textes sont courts et ne contiennent que le titre (tronqué) de la réclamation.
 */
public final class RecipientResolver {

    static final int MAX_TITLE_LENGTH = 80;

    private RecipientResolver() {
    }

    public static List<PlannedNotification> resolve(ClaimEventMessage event) {
        String title = quotedTitle(event);
        List<PlannedNotification> result = new ArrayList<>();
        switch (String.valueOf(event.type())) {
            case "CREATED" -> add(result, event.clientId(), NotificationType.CLAIM_CREATED,
                    "Votre réclamation " + title + " a bien été enregistrée.");
            case "ASSIGNED" -> assigned(event, title, result);
            case "STATUS_CHANGED" -> statusChanged(event, title, result);
            case "PUBLIC_COMMENT_ADDED" -> {
                if (isClient(event.actorRole())) {
                    add(result, event.agentId(), NotificationType.NEW_COMMENT,
                            "Nouveau message du client sur la réclamation " + title + ".");
                } else {
                    add(result, event.clientId(), NotificationType.NEW_COMMENT,
                            "Nouveau message sur votre réclamation " + title + ".");
                }
            }
            default -> {
                // CLASSIFICATION_CHANGED, AUTO_CLASSIFIED, CLASSIFICATION_FEEDBACK, type inconnu : rien.
            }
        }
        return result;
    }

    private static void assigned(ClaimEventMessage event, String title, List<PlannedNotification> result) {
        boolean reassignment = "ASSIGNED".equals(event.previousStatus()) || "IN_PROGRESS".equals(event.previousStatus());
        add(result, event.agentId(), NotificationType.CLAIM_ASSIGNED,
                "La réclamation " + title + " vous a été affectée.");
        String clientText;
        if (event.agentId() == null) {
            clientText = "Votre réclamation " + title + " a été transmise au service compétent.";
        } else if (reassignment) {
            clientText = "Votre réclamation " + title + " a été confiée à un autre agent.";
        } else {
            clientText = "Votre réclamation " + title + " a été confiée à un agent.";
        }
        add(result, event.clientId(), NotificationType.CLAIM_ASSIGNED, clientText);
    }

    private static void statusChanged(ClaimEventMessage event, String title, List<PlannedNotification> result) {
        String status = String.valueOf(event.status());
        if (isClient(event.actorRole())) {
            // Seules actions du client : clôturer ou rouvrir une réclamation résolue.
            switch (status) {
                case "CLOSED" -> add(result, event.agentId(), NotificationType.CLAIM_CLOSED,
                        "Le client a clôturé la réclamation " + title + ".");
                case "IN_PROGRESS" -> add(result, event.agentId(), NotificationType.CLAIM_REOPENED,
                        "Le client a rouvert la réclamation " + title + ".");
                default -> {
                    // aucune autre transition n'est permise au client
                }
            }
            return;
        }
        switch (status) {
            case "CLASSIFIED" -> add(result, event.clientId(), NotificationType.CLAIM_CLASSIFIED,
                    "Votre réclamation " + title + " a été classée et va être traitée par le service compétent.");
            case "IN_PROGRESS" -> add(result, event.clientId(), NotificationType.CLAIM_IN_PROGRESS,
                    "Votre réclamation " + title + " est en cours de traitement.");
            case "RESOLVED" -> add(result, event.clientId(), NotificationType.CLAIM_RESOLVED,
                    "Votre réclamation " + title + " a été résolue. Vous pouvez la clôturer ou la rouvrir.");
            case "REJECTED" -> add(result, event.clientId(), NotificationType.CLAIM_REJECTED,
                    "Votre réclamation " + title + " a été rejetée.");
            default -> {
                // ASSIGNED : notifié par l'événement ASSIGNED ; NEW : jamais une cible de transition.
            }
        }
    }

    private static void add(List<PlannedNotification> result, Long recipientId, NotificationType type, String message) {
        if (recipientId != null && recipientId > 0
                && result.stream().noneMatch(p -> p.recipientId().equals(recipientId))) {
            result.add(new PlannedNotification(recipientId, type, message));
        }
    }

    private static boolean isClient(String role) {
        return "CLIENT".equals(role);
    }

    /** « Colis jamais arrivé », tronqué à 80 caractères ; « n° 42 » si le titre manque. */
    static String quotedTitle(ClaimEventMessage event) {
        String title = event.claimTitle() == null ? "" : event.claimTitle().strip().replaceAll("\\s+", " ");
        if (title.isEmpty()) {
            return "n° " + event.claimId();
        }
        if (title.length() > MAX_TITLE_LENGTH) {
            title = title.substring(0, MAX_TITLE_LENGTH - 1).stripTrailing() + "…";
        }
        return "« " + title + " »";
    }
}
