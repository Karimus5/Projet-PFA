import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useNotifications } from './NotificationsContext';

/**
 * Ouvrir une notification : la marquer comme lue (si besoin) et aller sur la réclamation concernée.
 * La navigation n'attend pas le marquage : si le service ne répond pas, la réclamation s'ouvre
 * quand même et la notification reste non lue (le compteur se corrigera au prochain rafraîchissement).
 */
export function useOpenNotification() {
  const navigate = useNavigate();
  const { markRead } = useNotifications();

  return useCallback((notification) => {
    if (!notification.read) {
      markRead(notification.id).catch(() => {
        // état dégradé : pas de blocage
      });
    }
    if (notification.claimId != null) navigate(`/reclamations/${notification.claimId}`);
  }, [markRead, navigate]);
}
