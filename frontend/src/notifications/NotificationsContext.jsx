import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { notificationsApi } from '../api/notificationsApi';
import { useToast } from '../components/ui/Toast';

/**
 * Rafraîchissement du compteur de non lues. Objet modifiable (et non constantes) pour que les
 * tests puissent raccourcir les délais sans fausses horloges.
 * - interval : rythme normal (30 s) ;
 * - maxBackoff : plafond quand le service ne répond pas (le délai double à chaque échec) ;
 * - toastFetchSize : notifications non lues relues pour trouver les nouvelles (> 3 = résumé).
 */
export const NOTIFICATION_POLLING = { interval: 30_000, maxBackoff: 5 * 60_000, toastFetchSize: 4 };

const NotificationsContext = createContext(null);

function isHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * État partagé des notifications de l'utilisateur connecté (cloche, panneau, page) :
 * { count, error, loaded, version, refresh(), markRead(id), markAllRead(), markSeen(list) }.
 *
 * - Le compteur est relu toutes les 30 s, SEULEMENT quand l'onglet est visible ; au retour sur
 *   l'onglet, il est relu tout de suite. En cas d'échec, le délai double (jusqu'à 5 min) : un
 *   service arrêté n'est pas sollicité inutilement, et le reste de l'application n'est pas bloqué.
 * - Nouvelles notifications : repérées par leur id (croissant), comparé au plus grand id déjà
 *   connu. Au démarrage, ce qui existe déjà ne déclenche aucun toast. Ensuite, au plus 3 toasts
 *   (au-delà : un seul résumé). `version` augmente à chaque arrivée (la page se recharge).
 * - Monté dans la mise en page connectée : déconnexion = démontage = arrêt du rafraîchissement.
 */
export function NotificationsProvider({ children }) {
  const toast = useToast();
  const [state, setState] = useState({ count: 0, error: null, loaded: false, version: 0 });
  const lastCount = useRef(null);
  // Plus grand id de notification déjà connu (null = pas encore établi).
  const maxSeenId = useRef(null);
  const inFlight = useRef(null);
  const failures = useRef(0);
  const mounted = useRef(true);

  const markSeen = useCallback((notifications) => {
    for (const n of notifications ?? []) {
      if (maxSeenId.current === null || n.id > maxSeenId.current) maxSeenId.current = n.id;
    }
  }, []);

  /** Après une hausse du compteur : toasts pour les notifications plus récentes que la dernière connue. */
  const announceNew = useCallback(async (count, previous) => {
    const baselineKnown = maxSeenId.current !== null;
    const page = await notificationsApi.list({ read: false, size: NOTIFICATION_POLLING.toastFetchSize });
    const fresh = baselineKnown ? page.content.filter((n) => n.id > maxSeenId.current) : [];
    markSeen(page.content);
    if (!mounted.current || fresh.length === 0) return false;
    if (fresh.length > 3) {
      toast.notify(`${Math.max(fresh.length, count - previous)} nouvelles notifications`);
    } else {
      // Ordre chronologique : la plus récente arrive en dernier, en bas de la pile.
      [...fresh].reverse().forEach((n) => toast.notify(n.message));
    }
    return true;
  }, [markSeen, toast]);

  const refresh = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    const run = (async () => {
      try {
        const { count } = await notificationsApi.unreadCount();
        const previous = lastCount.current;
        lastCount.current = count;
        let arrived = false;
        if (previous === null) {
          // Premier chargement : établir le point de départ sans toast.
          if (count > 0 && maxSeenId.current === null) {
            try {
              markSeen((await notificationsApi.list({ read: false, size: 1 })).content);
            } catch {
              // point de départ inconnu : il sera établi à la prochaine hausse, sans toast
            }
          } else if (count === 0 && maxSeenId.current === null) {
            // Aucune non lue : toute non lue qui apparaîtra sera nouvelle.
            maxSeenId.current = 0;
          }
        } else if (count > previous) {
          try {
            arrived = await announceNew(count, previous);
          } catch {
            // liste indisponible : le compteur suffit
          }
        }
        failures.current = 0;
        if (mounted.current) {
          setState((s) => ({ count, error: null, loaded: true, version: arrived ? s.version + 1 : s.version }));
        }
        return true;
      } catch (err) {
        failures.current += 1;
        // 401 : la déconnexion est déjà gérée par api/client.js.
        if (mounted.current) setState((s) => ({ ...s, error: err, loaded: true }));
        return false;
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run;
  }, [announceNew, markSeen]);

  // Rafraîchissement périodique, suspendu quand l'onglet est caché.
  useEffect(() => {
    mounted.current = true;
    let timer = null;
    let stopped = false;

    const schedule = () => {
      clearTimeout(timer);
      const { interval, maxBackoff } = NOTIFICATION_POLLING;
      const delay = failures.current === 0 ? interval : Math.min(interval * 2 ** failures.current, maxBackoff);
      timer = setTimeout(tick, delay);
    };
    async function tick() {
      if (stopped || isHidden()) return; // reprise au prochain « visibilitychange »
      await refresh();
      if (!stopped && !isHidden()) schedule();
    }
    function onVisibilityChange() {
      clearTimeout(timer);
      if (!isHidden()) tick();
    }

    tick();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopped = true;
      mounted.current = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [refresh]);

  /** Relit le compteur APRÈS une modification (une lecture en cours peut dater d'avant). */
  const refreshAfterChange = useCallback(() => {
    const pending = inFlight.current;
    return pending ? pending.then(() => refresh()) : refresh();
  }, [refresh]);

  const markRead = useCallback(async (id) => {
    const updated = await notificationsApi.markRead(id);
    refreshAfterChange();
    return updated;
  }, [refreshAfterChange]);

  const markAllRead = useCallback(async () => {
    const result = await notificationsApi.markAllRead();
    if (mounted.current) setState((s) => ({ ...s, count: 0 }));
    refreshAfterChange();
    return result;
  }, [refreshAfterChange]);

  const value = useMemo(
    () => ({ ...state, refresh, markRead, markAllRead, markSeen }),
    [state, refresh, markRead, markAllRead, markSeen],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications() {
  const context = useContext(NotificationsContext);
  if (!context) throw new Error('useNotifications doit être utilisé à l’intérieur de <NotificationsProvider>.');
  return context;
}
