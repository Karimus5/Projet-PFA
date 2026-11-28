import { useEffect, useRef, useState } from 'react';
import { openClaimStream } from '../api/claimStream';

/**
 * Réglages du direct (objet modifiable : les tests raccourcissent les délais).
 * - backoffBase / backoffMax : reconnexion à délai croissant (1 s, 2 s, 4 s… 30 s) ;
 * - maxFailures : échecs consécutifs avant de passer à l'actualisation périodique ;
 * - pollInterval : actualisation périodique (15 s, onglet visible seulement) ;
 * - streamRetry : en actualisation périodique, nouvel essai du flux (2 min) ;
 * - hiddenClose : onglet caché depuis ce délai → flux fermé (tout est relu au retour) ;
 * - debounce : événements rapprochés regroupés en une seule relecture (statut + affectation…).
 */
export const LIVE_SETTINGS = {
  backoffBase: 1000,
  backoffMax: 30_000,
  maxFailures: 3,
  pollInterval: 15_000,
  streamRetry: 120_000,
  hiddenClose: 120_000,
  debounce: 150,
};

/** Événements de données (le reste = contrôle). */
export const DATA_EVENTS = ['comment-added', 'status-changed', 'assignment-changed', 'claim-updated', 'attachment-added'];

function isHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/**
 * Mises à jour en direct du détail d'une réclamation (étape R).
 *
 * Renvoie le mode : 'connecting' | 'live' | 'polling' | 'paused' | 'off'.
 * - onChange(events) : un ou plusieurs événements de données (regroupés) → relire la réclamation ;
 * - onResync() : relecture complète (connexion établie, retour sur l'onglet, actualisation
 *   périodique) : rien n'est manqué même si des événements sont passés pendant une coupure ;
 * - onRevoked() : la réclamation n'est plus visible (404 à l'ouverture, « access-revoked »).
 *
 * Fermetures du serveur : token-expired / stream-expired / shutdown → reconnexion (la gateway
 * revérifie le jeton : 401 → déconnexion centralisée) ; replaced (trop d'onglets) →
 * actualisation périodique, pour ne pas fermer à son tour le flux d'un autre onglet.
 */
export function useClaimLiveUpdates(claimId, { enabled = true, onChange, onResync, onRevoked } = {}) {
  const [mode, setMode] = useState(enabled ? 'connecting' : 'off');
  const callbacks = useRef({ onChange, onResync, onRevoked });
  callbacks.current = { onChange, onResync, onRevoked };

  useEffect(() => {
    if (!enabled || claimId == null) {
      setMode('off');
      return undefined;
    }
    let stopped = false;
    let controller = null;
    let failures = 0;
    let state = 'connecting';
    let reconnectTimer = null;
    let pollTimer = null;
    let retryTimer = null;
    let hiddenTimer = null;
    let debounceTimer = null;
    let pending = [];

    const set = (next) => {
      state = next;
      if (!stopped) setMode(next);
    };
    const clearTimers = () => {
      clearTimeout(reconnectTimer);
      clearInterval(pollTimer);
      clearTimeout(retryTimer);
      pollTimer = null;
    };

    function flush() {
      debounceTimer = null;
      const events = pending;
      pending = [];
      if (!stopped && events.length > 0) callbacks.current.onChange?.(events);
    }

    function handleEvent({ event, data }) {
      if (event === 'ready') {
        failures = 0;
        clearTimers();
        set('live');
        callbacks.current.onResync?.();
      } else if (DATA_EVENTS.includes(event)) {
        pending.push({ type: event, ...(data ?? {}) });
        if (!debounceTimer) debounceTimer = setTimeout(flush, LIVE_SETTINGS.debounce);
      } else if (event === 'access-revoked') {
        stop('off');
        callbacks.current.onRevoked?.();
      }
    }

    function startPolling() {
      set('polling');
      if (!pollTimer) {
        pollTimer = setInterval(() => {
          if (!isHidden()) callbacks.current.onResync?.();
        }, LIVE_SETTINGS.pollInterval);
      }
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => {
        if (!stopped && !isHidden()) connect();
      }, LIVE_SETTINGS.streamRetry);
    }

    function scheduleReconnect() {
      failures += 1;
      if (failures >= LIVE_SETTINGS.maxFailures) {
        startPolling();
        return;
      }
      if (state !== 'polling') set('connecting');
      const delay = Math.min(LIVE_SETTINGS.backoffBase * 2 ** (failures - 1), LIVE_SETTINGS.backoffMax);
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        if (!stopped && !isHidden()) connect();
      }, delay);
    }

    async function connect() {
      if (stopped) return;
      controller?.abort();
      const own = new AbortController();
      controller = own;
      if (state !== 'polling') set('connecting');
      try {
        const last = await openClaimStream(claimId, { signal: own.signal, onEvent: handleEvent });
        if (stopped || own.signal.aborted || controller !== own) return;
        controller = null;
        if (last === 'access-revoked') return; // déjà traité
        if (last === 'replaced') {
          startPolling();
        } else {
          // Fin normale (expiration, arrêt du serveur) ou coupure : reconnexion progressive.
          scheduleReconnect();
        }
      } catch (err) {
        if (stopped || own.signal.aborted || controller !== own) return;
        controller = null;
        if (err.status === 401) {
          stop('off'); // déconnexion gérée par api/client.js
        } else if (err.status === 404) {
          stop('off');
          callbacks.current.onRevoked?.();
        } else {
          scheduleReconnect();
        }
      }
    }

    function stop(finalMode) {
      clearTimers();
      clearTimeout(debounceTimer);
      debounceTimer = null;
      controller?.abort();
      controller = null;
      set(finalMode);
    }

    function onVisibilityChange() {
      if (isHidden()) {
        clearTimeout(hiddenTimer);
        hiddenTimer = setTimeout(() => {
          if (state === 'off') return;
          stop('paused'); // onglet caché longtemps : flux fermé
        }, LIVE_SETTINGS.hiddenClose);
        return;
      }
      clearTimeout(hiddenTimer);
      if (state === 'paused') {
        failures = 0;
        callbacks.current.onResync?.();
        connect();
      } else if (state === 'polling') {
        callbacks.current.onResync?.();
      } else if (state === 'connecting' && !controller) {
        connect();
      }
    }

    connect();
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      stopped = true;
      clearTimers();
      clearTimeout(hiddenTimer);
      clearTimeout(debounceTimer);
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [claimId, enabled]);

  return mode;
}
