package ma.emsi.reclamations.notification.messaging;

import ma.emsi.reclamations.notification.service.InvalidEventException;
import ma.emsi.reclamations.notification.service.NotificationService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

/**
 * Consomme les événements des réclamations. Broker arrêté : le conteneur d'écoute retente la
 * connexion toutes les 5 s (spring.rabbitmq.listener.simple.recovery-interval) et reprend seul ;
 * le service démarre et son API répond même sans broker.
 *
 * <p>Erreur technique (base indisponible…) : 3 tentatives, puis dead letter. Événement
 * inexploitable : dead letter directement (une nouvelle tentative ne changerait rien).
 */
@Component
public class ClaimEventListener {

    private static final Logger log = LoggerFactory.getLogger(ClaimEventListener.class);

    private final NotificationService notifications;

    public ClaimEventListener(NotificationService notifications) {
        this.notifications = notifications;
    }

    @RabbitListener(id = "claim-events", queues = "${notifications.messaging.queue}")
    public void onClaimEvent(ClaimEventMessage event) {
        try {
            notifications.handle(event);
        } catch (InvalidEventException e) {
            log.warn("Événement rejeté vers la dead letter : {}", e.getMessage());
            throw new AmqpRejectAndDontRequeueException(e.getMessage(), e);
        }
    }
}
