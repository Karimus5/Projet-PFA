import { Bell, BellOff, CheckCheck } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { notificationsApi } from '../../api/notificationsApi';
import { useNotifications } from '../../notifications/NotificationsContext';
import { badgeLabel, unreadLabel } from '../../notifications/notificationTypes';
import { useOpenNotification } from '../../notifications/useOpenNotification';
import { ListSkeleton } from '../ui/Skeleton';
import { EmptyState, ErrorState } from '../ui/States';
import { useToast } from '../ui/Toast';
import NotificationContent from './NotificationItem';

/** Nombre de notifications affichées dans le panneau (les plus récentes). */
export const PANEL_SIZE = 8;

const UNAVAILABLE = 'Le service de notifications ne répond pas. Le reste de l’application fonctionne normalement.';

/**
 * Cloche de l'en-tête (BF10) : pastille des non lues (« 9+ » au-delà de 9) et panneau déroulant des
 * dernières notifications.
 * - Clavier : bouton à divulgation (aria-expanded) ; à l'ouverture le focus va dans le panneau,
 *   flèches haut / bas entre les notifications, Échap referme et rend le focus à la cloche ; le
 *   panneau se ferme aussi au clic extérieur ou quand le focus le quitte.
 * - Lecteurs d'écran : le nom de la cloche donne le nombre de non lues ; chaque notification non
 *   lue est annoncée « Non lue ».
 * - Service indisponible : cloche barrée, panneau avec « Réessayer » ; rien d'autre n'est bloqué.
 */
export default function NotificationBell() {
  const { count, error, loaded, version, refresh, markAllRead, markSeen } = useNotifications();
  const openNotification = useOpenNotification();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState({ items: null, error: null, loading: false });
  const [markingAll, setMarkingAll] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const panelRef = useRef(null);
  const panelId = useId();
  const titleId = useId();
  const run = useRef(0);

  const degraded = Boolean(error);
  const badge = degraded ? null : badgeLabel(count);
  const buttonLabel = degraded
    ? 'Notifications (service indisponible)'
    : `Notifications, ${loaded ? unreadLabel(count) : 'chargement'}`;

  const close = useCallback((restoreFocus) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  const load = useCallback(async () => {
    const id = ++run.current;
    setList((s) => ({ ...s, loading: true, error: null }));
    try {
      const page = await notificationsApi.list({ size: PANEL_SIZE });
      if (id !== run.current) return;
      markSeen(page.content);
      setList({ items: page.content, error: null, loading: false });
    } catch (err) {
      if (id === run.current) setList({ items: null, error: err, loading: false });
    }
  }, [markSeen]);

  // Ouverture (et nouvelle arrivée pendant que le panneau est ouvert) : relire la liste.
  useEffect(() => {
    if (open) load();
  }, [open, version, load]);

  useEffect(() => {
    if (open) panelRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event) {
      if (!rootRef.current?.contains(event.target)) close(false);
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, close]);

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const items = [...(panelRef.current?.querySelectorAll('[data-notification]') ?? [])];
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown'
      ? items[index < 0 ? 0 : Math.min(index + 1, items.length - 1)]
      : items[index <= 0 ? 0 : index - 1];
    next.focus();
  }

  function onBlur(event) {
    // Le focus quitte la cloche et le panneau (Tab) : fermer.
    if (open && event.relatedTarget && !rootRef.current?.contains(event.relatedTarget)) close(false);
  }

  async function handleMarkAll() {
    setMarkingAll(true);
    try {
      await markAllRead();
      setList((s) => ({ ...s, items: s.items?.map((n) => ({ ...n, read: true })) ?? s.items }));
    } catch (err) {
      toast.error(`Impossible de tout marquer comme lu : ${err.message}`);
    } finally {
      setMarkingAll(false);
    }
  }

  function handleOpenItem(notification) {
    close(false);
    openNotification(notification);
  }

  function toggle() {
    if (!open && degraded) refresh();
    setOpen((value) => !value);
  }

  const items = list.items ?? [];

  return (
    <div ref={rootRef} className="relative" onKeyDown={open ? onKeyDown : undefined} onBlur={onBlur}>
      <button
        ref={buttonRef}
        type="button"
        aria-label={buttonLabel}
        aria-expanded={open}
        aria-controls={panelId}
        title={degraded ? 'Notifications — service indisponible' : 'Notifications'}
        onClick={toggle}
        className="btn-ghost btn-icon relative"
      >
        {degraded ? <BellOff aria-hidden="true" className="text-fg-subtle" /> : <Bell aria-hidden="true" />}
        {badge && (
          <span
            aria-hidden="true"
            data-testid="notification-badge"
            className="absolute -right-0.5 -top-0.5 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-accent px-1 font-mono text-[0.625rem] font-semibold leading-none text-accent-fg ring-2 ring-surface"
          >
            {badge}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          tabIndex={-1}
          className="z-40 animate-pop-in overflow-hidden rounded-lg border border-line bg-surface shadow-overlay outline-none max-sm:fixed max-sm:inset-x-4 max-sm:top-[4.25rem] sm:absolute sm:right-0 sm:mt-2 sm:w-96"
        >
          <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3">
            <h2 id={titleId} className="text-sm font-semibold text-fg">
              Notifications{' '}
              {/* Espace explicite : la marge seule donnait le nom accessible « Notifications3 non lues ». */}
              <span className="ml-1.5 font-mono text-xs font-normal text-fg-subtle">
                {degraded ? 'indisponibles' : unreadLabel(count)}
              </span>
            </h2>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={handleMarkAll}
              disabled={degraded || count === 0 || markingAll}
            >
              <CheckCheck aria-hidden="true" />
              Tout marquer comme lu
            </button>
          </div>

          <div className="max-h-[min(28rem,70vh)] overflow-y-auto">
            {list.error ? (
              <ErrorState compact title="Notifications indisponibles" message={UNAVAILABLE} onRetry={() => { refresh(); load(); }} />
            ) : list.loading && list.items === null ? (
              <div className="p-3"><ListSkeleton rows={3} label="Chargement des notifications…" /></div>
            ) : items.length === 0 ? (
              <EmptyState compact title="Aucune notification">
                L’avancement de vos réclamations s’affichera ici.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {items.map((n) => (
                  <li key={n.id}>
                    <button
                      type="button"
                      data-notification
                      onClick={() => handleOpenItem(n)}
                      className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 ${
                        n.read ? '' : 'bg-accent-soft/40'
                      }`}
                    >
                      <NotificationContent notification={n} compact />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t border-line px-4 py-2.5 text-center">
            <Link to="/notifications" onClick={() => close(false)} className="link text-sm">
              Voir toutes les notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
