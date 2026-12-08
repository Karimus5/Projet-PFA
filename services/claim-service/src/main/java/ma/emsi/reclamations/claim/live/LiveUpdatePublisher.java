package ma.emsi.reclamations.claim.live;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Point d'entrée des services métier vers le flux en direct (étape R). Comme
 * ClaimEventDispatcher : l'événement part APRÈS le commit (rien si l'action échoue ou est
 * annulée), et une erreur ne remonte jamais vers l'action de l'utilisateur. Indépendant de
 * RabbitMQ : le contrat des messages vers notification-service n'est pas modifié.
 */
@Component
public class LiveUpdatePublisher {

    private static final Logger log = LoggerFactory.getLogger(LiveUpdatePublisher.class);

    private final ClaimStreamRegistry registry;

    public LiveUpdatePublisher(ClaimStreamRegistry registry) {
        this.registry = registry;
    }

    public void publishAfterCommit(LiveUpdate update) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    safeBroadcast(update);
                }
            });
        } else {
            safeBroadcast(update);
        }
    }

    private void safeBroadcast(LiveUpdate update) {
        try {
            registry.broadcast(update); // asynchrone : ne fait que déposer dans la file d'envoi
        } catch (RuntimeException e) {
            log.warn("Flux en direct : événement {} non diffusé (réclamation {})", update.type(), update.claimId(), e);
        }
    }
}
