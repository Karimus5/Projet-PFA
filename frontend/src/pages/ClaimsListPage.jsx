import { ClipboardList, FilePlus2, RefreshCw, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { claimsApi } from '../api/claimsApi';
import { useAuth } from '../auth/AuthContext';
import { STATUSES, STATUS_LABELS } from '../claims/claimRules';
import { describeError } from '../claims/errors';
import Pagination from '../components/claims/Pagination';
import AiBadge from '../components/claims/AiBadge';
import StatusBadge from '../components/claims/StatusBadge';
import { ListSkeleton } from '../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../components/ui/States';
import { isAiClassified } from '../claims/aiRules';
import { claimRef } from '../navigation';
import { formatDateTime } from '../utils/format';

const PAGE_SIZE = 10;

const TEXTS = {
  CLIENT: {
    title: 'Mes réclamations',
    intro: 'Suivez l’avancement de vos réclamations et consultez les réponses des agents.',
    empty: 'Vous n’avez encore soumis aucune réclamation.',
  },
  AGENT: {
    title: 'Réclamations du service',
    intro: 'Réclamations de vos services et celles qui vous sont affectées.',
    empty: 'Aucune réclamation à traiter.',
  },
  ADMIN: {
    title: 'Toutes les réclamations',
    intro: 'Classez et affectez les nouvelles réclamations, suivez l’ensemble du traitement.',
    empty: 'Aucune réclamation.',
  },
};

/*
 * Tableau responsive SANS double rendu : un seul <table> (rôles ARIA explicites, conservés même
 * quand l'affichage change) ; sous md, chaque ligne devient une carte (classes max-md:).
 * Ligne entièrement cliquable : le lien du titre s'étend sur la ligne (after:absolute), un seul
 * arrêt de tabulation par réclamation.
 */
const th = 'px-4 py-3 text-left font-mono text-[0.6875rem] font-medium uppercase tracking-wider text-fg-subtle';
const td = 'px-4 py-3.5 align-middle max-md:p-0';

/**
 * Liste paginée des réclamations visibles par l'utilisateur (BF7, BF11, BF23), filtrable par statut.
 * Filtre et page sont dans l'URL (?statut=...&page=...) : le bouton Retour du navigateur les conserve.
 * Ni tri ni recherche : le backend ne les propose pas (ordre = création décroissante).
 */
export default function ClaimsListPage() {
  const { user } = useAuth();
  const texts = TEXTS[user.role] ?? TEXTS.CLIENT;
  const [searchParams, setSearchParams] = useSearchParams();
  const status = STATUSES.includes(searchParams.get('statut')) ? searchParams.get('statut') : '';
  const page = Math.max(0, Number.parseInt(searchParams.get('page') ?? '0', 10) || 0);
  const staff = user.role !== 'CLIENT';
  // « À confirmer » : agents et admins seulement (le serveur répond 403 à un client).
  const toConfirm = staff && searchParams.get('aconfirmer') === '1';

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await claimsApi.list({ status: status || undefined, toConfirm, page, size: PAGE_SIZE }));
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [status, toConfirm, page]);

  useEffect(() => {
    load();
  }, [load]);

  /** Filtres et page dans l'URL : ?statut=...&aconfirmer=1&page=... (Retour du navigateur conservé). */
  function updateParams(nextStatus, nextPage, nextToConfirm = toConfirm) {
    const params = {};
    if (nextStatus) params.statut = nextStatus;
    if (nextToConfirm) params.aconfirmer = '1';
    if (nextPage > 0) params.page = String(nextPage);
    setSearchParams(params);
  }

  const claims = data?.content ?? [];
  const filtered = Boolean(status) || toConfirm;
  const emptyText = toConfirm
    ? `Aucune réclamation à confirmer${status ? ` au statut « ${STATUS_LABELS[status]} »` : ''}.`
    : status
      ? `Aucune réclamation au statut « ${STATUS_LABELS[status]} ».`
      : texts.empty;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">{texts.title}</h1>
          <p className="mt-1 text-sm text-fg-muted">{texts.intro}</p>
        </div>
        {user.role === 'CLIENT' && (
          <Link to="/reclamations/nouvelle" className="btn-primary">
            <FilePlus2 aria-hidden="true" />
            Nouvelle réclamation
          </Link>
        )}
      </div>

      {/* Filtres : une seule rangée, au-dessus de la liste */}
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface p-4 shadow-card">
        <div className="w-full sm:w-60">
          <label htmlFor="filtre-statut" className="label">Filtrer par statut</label>
          <select id="filtre-statut" className="input" value={status} onChange={(e) => updateParams(e.target.value, 0)}>
            <option value="">Tous les statuts</option>
            {STATUSES.map((value) => (
              <option key={value} value={value}>{STATUS_LABELS[value]}</option>
            ))}
          </select>
        </div>
        {staff && (
          <label
            className={`flex h-[2.375rem] cursor-pointer items-center gap-2 rounded-md border px-3 text-sm font-medium transition-colors ${
              toConfirm ? 'border-accent bg-accent-soft text-accent-soft-fg' : 'border-line-strong text-fg hover:bg-surface-2'
            }`}
          >
            <input
              type="checkbox"
              className="size-4 accent-[var(--accent)]"
              checked={toConfirm}
              onChange={(e) => updateParams(status, 0, e.target.checked)}
            />
            <Sparkles aria-hidden="true" className="size-4" />
            À confirmer
            <span className="sr-only">(classements IA non vérifiés)</span>
          </label>
        )}
        {user.role === 'ADMIN' && status !== 'NEW' && (
          <button type="button" className="btn-secondary" onClick={() => updateParams('NEW', 0, false)}>
            <ClipboardList aria-hidden="true" />
            Nouvelles à classer
          </button>
        )}
        <div className="ml-auto flex items-center gap-2">
          {filtered && (
            <button type="button" className="btn-ghost" onClick={() => updateParams('', 0, false)}>
              <X aria-hidden="true" />
              Effacer les filtres
            </button>
          )}
          <button type="button" className="btn-secondary" onClick={load} disabled={loading}>
            <RefreshCw aria-hidden="true" className={loading ? 'animate-spin' : ''} />
            Actualiser
          </button>
        </div>
      </div>

      <section className="overflow-hidden rounded-lg border border-line bg-surface shadow-card max-md:border-0 max-md:bg-transparent max-md:shadow-none" aria-label="Liste des réclamations">
        {loading && !data ? (
          <ListSkeleton label="Chargement des réclamations…" />
        ) : error ? (
          <ErrorState title="Impossible de charger les réclamations" message={error} onRetry={load} />
        ) : claims.length === 0 ? (
          <EmptyState
            title={emptyText}
            action={filtered ? (
              <button type="button" className="btn-secondary" onClick={() => updateParams('', 0, false)}>Afficher toutes les réclamations</button>
            ) : user.role === 'CLIENT' ? (
              <Link to="/reclamations/nouvelle" className="btn-primary"><FilePlus2 aria-hidden="true" />Soumettre une réclamation</Link>
            ) : null}
          />
        ) : (
          <table role="table" className={`w-full text-sm max-md:block ${loading ? 'opacity-60' : ''}`}>
            <thead role="rowgroup" className="border-b border-line bg-surface-2 max-md:sr-only">
              <tr role="row">
                <th role="columnheader" scope="col" className={th}>N°</th>
                <th role="columnheader" scope="col" className={th}>Titre</th>
                <th role="columnheader" scope="col" className={th}>Statut</th>
                <th role="columnheader" scope="col" className={th}>Catégorie</th>
                <th role="columnheader" scope="col" className={th}>Service</th>
                {staff && <th role="columnheader" scope="col" className={th}>Agent</th>}
                <th role="columnheader" scope="col" className={th}>Mise à jour</th>
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-line max-md:block max-md:space-y-3 max-md:divide-y-0">
              {claims.map((claim) => (
                <tr
                  role="row"
                  key={claim.id}
                  className="group relative transition-colors hover:bg-surface-2 focus-within:bg-surface-2
                    max-md:grid max-md:grid-cols-[1fr_auto] max-md:gap-x-3 max-md:gap-y-1.5 max-md:rounded-lg max-md:border max-md:border-line max-md:bg-surface max-md:p-4 max-md:shadow-card"
                >
                  <td role="cell" className={`${td} whitespace-nowrap font-mono text-xs text-fg-subtle max-md:col-start-1 max-md:row-start-1`}>
                    {claimRef(claim.id)}
                  </td>
                  <td role="cell" className={`${td} max-md:col-span-2 max-md:row-start-2`}>
                    <Link
                      to={`/reclamations/${claim.id}`}
                      className="font-medium text-fg group-hover:text-accent after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:outline-2 focus-visible:after:outline-ring max-md:text-[0.9375rem]"
                    >
                      {claim.title}
                    </Link>
                  </td>
                  <td role="cell" className={`${td} max-md:col-start-2 max-md:row-start-1 max-md:justify-self-end`}>
                    <StatusBadge status={claim.status} />
                  </td>
                  <td role="cell" className={`${td} whitespace-nowrap text-fg max-md:col-span-2 max-md:inline max-md:text-xs max-md:text-fg-muted`}>
                    <span className="md:hidden">Catégorie : </span>
                    {claim.category?.name ?? '—'}
                    {staff && isAiClassified(claim) && <span className="relative ml-1.5"><AiBadge /></span>}
                  </td>
                  <td role="cell" className={`${td} whitespace-nowrap text-fg max-md:hidden`}>{claim.service?.name ?? '—'}</td>
                  {staff && (
                    <td role="cell" className={`${td} whitespace-nowrap text-fg max-md:col-span-2 max-md:text-xs max-md:text-fg-muted`}>
                      <span className="md:hidden">Agent : </span>
                      {claim.assignedAgent ? (
                        <>
                          {claim.assignedAgent.name}
                          {claim.assignedAgent.id === user.id && (
                            <span className="ml-1.5 rounded-full bg-accent-soft px-1.5 py-0.5 text-[0.6875rem] font-medium text-accent-soft-fg">vous</span>
                          )}
                        </>
                      ) : (
                        <span className="text-fg-subtle">Non affectée</span>
                      )}
                    </td>
                  )}
                  <td role="cell" className={`${td} whitespace-nowrap font-mono text-xs text-fg-muted max-md:col-span-2 max-md:text-fg-subtle`}>
                    <span className="font-sans md:hidden">Mise à jour : </span>
                    {formatDateTime(claim.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {data && !error && (
        <Pagination
          page={data.page}
          totalPages={data.totalPages}
          totalElements={data.totalElements}
          disabled={loading}
          onChange={(next) => updateParams(status, next, toConfirm)}
        />
      )}
    </div>
  );
}
