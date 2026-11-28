import { Check, CheckCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { notificationsApi } from '../api/notificationsApi';
import { describeError } from '../claims/errors';
import Pagination from '../components/claims/Pagination';
import NotificationContent from '../components/notifications/NotificationItem';
import { ListSkeleton } from '../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useToast } from '../components/ui/Toast';
import { useNotifications } from '../notifications/NotificationsContext';
import { unreadLabel } from '../notifications/notificationTypes';
import { useOpenNotification } from '../notifications/useOpenNotification';

export const PAGE_SIZE = 10;

const FILTERS = [
  { id: 'toutes', label: 'Toutes' },
  { id: 'non-lues', label: 'Non lues' },
];

/**
 * Toutes les notifications de l'utilisateur (BF10), les plus récentes d'abord, 10 par page.
 * Filtre et page dans l'URL (?filtre=non-lues&page=1) : le bouton Retour les conserve.
 * Cliquer une notification la marque comme lue et ouvre la réclamation ; « Marquer comme lue »
 * le fait sans quitter la page.
 */
export default function NotificationsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const unreadOnly = searchParams.get('filtre') === 'non-lues';
  const page = Math.max(0, Number.parseInt(searchParams.get('page') ?? '0', 10) || 0);
  const { count, error: countError, version, markRead, markAllRead, markSeen } = useNotifications();
  const openNotification = useOpenNotification();
  const toast = useToast();

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = useRef(0);

  const updateParams = useCallback((nextUnreadOnly, nextPage) => {
    const params = {};
    if (nextUnreadOnly) params.filtre = 'non-lues';
    if (nextPage > 0) params.page = String(nextPage);
    setSearchParams(params);
  }, [setSearchParams]);

  const load = useCallback(async ({ quiet = false } = {}) => {
    const id = ++run.current;
    if (!quiet) setLoading(true);
    setError(null);
    try {
      const result = await notificationsApi.list({ read: unreadOnly ? false : undefined, page, size: PAGE_SIZE });
      if (id !== run.current) return;
      markSeen(result.content);
      // Page devenue vide (ex. dernière non lue marquée) : revenir à la précédente.
      if (result.content.length === 0 && page > 0) {
        updateParams(unreadOnly, Math.min(page - 1, Math.max(0, result.totalPages - 1)));
        return;
      }
      setData(result);
    } catch (err) {
      if (id === run.current) setError(describeError(err));
    } finally {
      if (id === run.current) setLoading(false);
    }
  }, [unreadOnly, page, markSeen, updateParams]);

  useEffect(() => {
    load();
  }, [load]);

  // Nouvelle notification arrivée pendant la consultation de la première page : l'afficher.
  const firstVersion = useRef(version);
  useEffect(() => {
    if (version !== firstVersion.current && page === 0) load({ quiet: true });
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleMarkRead(notification) {
    setBusy(true);
    try {
      await markRead(notification.id);
      await load({ quiet: true });
    } catch (err) {
      toast.error(`Impossible de marquer la notification comme lue : ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkAll() {
    setBusy(true);
    try {
      const { updated } = await markAllRead();
      toast.success(updated > 1 ? `${updated} notifications marquées comme lues.` : 'Notification marquée comme lue.');
      if (unreadOnly && page > 0) updateParams(true, 0);
      else await load({ quiet: true });
    } catch (err) {
      toast.error(`Impossible de tout marquer comme lu : ${err.message}`);
    } finally {
      setBusy(false);
    }
  }

  const notifications = data?.content ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Notifications</h1>
          <p className="mt-1 text-sm text-fg-muted">
            Les étapes importantes de vos réclamations : enregistrement, affectation, réponse, clôture.
            {!countError && <span className="ml-1 font-mono text-xs text-fg-subtle">({unreadLabel(count)})</span>}
          </p>
        </div>
        <button
          type="button"
          className="btn-secondary"
          onClick={handleMarkAll}
          disabled={busy || count === 0 || Boolean(countError)}
        >
          <CheckCheck aria-hidden="true" />
          Tout marquer comme lu
        </button>
      </div>

      <div role="group" aria-label="Filtrer les notifications" className="inline-flex rounded-md border border-line bg-surface p-1 shadow-card">
        {FILTERS.map((filter) => {
          const active = (filter.id === 'non-lues') === unreadOnly;
          return (
            <button
              key={filter.id}
              type="button"
              aria-pressed={active}
              onClick={() => updateParams(filter.id === 'non-lues', 0)}
              className={`rounded px-3 py-1.5 text-sm font-medium transition-colors ${
                active ? 'bg-accent-soft text-accent-soft-fg' : 'text-fg-muted hover:bg-surface-2 hover:text-fg'
              }`}
            >
              {filter.label}
            </button>
          );
        })}
      </div>

      <section aria-label="Liste des notifications" className="card overflow-hidden p-0">
        {error ? (
          <ErrorState title="Notifications indisponibles" message={error} onRetry={() => load()} />
        ) : loading && !data ? (
          <div className="p-4"><ListSkeleton rows={5} label="Chargement des notifications…" /></div>
        ) : notifications.length === 0 ? (
          <EmptyState title={unreadOnly ? 'Aucune notification non lue' : 'Aucune notification'}>
            {unreadOnly
              ? 'Vous êtes à jour : toutes vos notifications ont été lues.'
              : 'Vous recevrez ici une notification à chaque étape importante de vos réclamations.'}
          </EmptyState>
        ) : (
          <ul className="divide-y divide-line" aria-busy={loading}>
            {notifications.map((n) => (
              <li key={n.id} className={`flex items-center gap-2 pr-3 ${n.read ? '' : 'bg-accent-soft/40'}`}>
                <button
                  type="button"
                  onClick={() => openNotification(n)}
                  disabled={n.claimId == null && n.read}
                  className="flex min-w-0 flex-1 items-start gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
                >
                  <NotificationContent notification={n} />
                </button>
                {!n.read && (
                  <button
                    type="button"
                    className="btn-ghost btn-icon shrink-0"
                    aria-label={`Marquer comme lue : ${n.message}`}
                    title="Marquer comme lue"
                    disabled={busy}
                    onClick={() => handleMarkRead(n)}
                  >
                    <Check aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {data && !error && (
        <Pagination
          page={data.page}
          totalPages={data.totalPages}
          totalElements={data.totalElements}
          onChange={(next) => updateParams(unreadOnly, next)}
          disabled={loading}
          noun="notification"
        />
      )}
    </div>
  );
}
