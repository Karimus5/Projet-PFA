import { ArrowLeft, CalendarClock, FileText, History, Info as InfoIcon, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { claimsApi } from '../api/claimsApi';
import { useAuth } from '../auth/AuthContext';
import {
  canAddComplement,
  canAssign,
  canClassifyNew,
  canCorrectClassification,
} from '../claims/claimRules';
import { canReviewAiClassification, isAiClassified } from '../claims/aiRules';
import { describeError } from '../claims/errors';
import { ageOf } from '../claims/lifecycle';
import { useClaimLiveUpdates } from '../claims/useClaimLiveUpdates';
import Alert from '../components/Alert';
import AiBadge from '../components/claims/AiBadge';
import AiClassificationPanel from '../components/claims/AiClassificationPanel';
import AssignmentPanel from '../components/claims/AssignmentPanel';
import AttachmentsSection from '../components/claims/AttachmentsSection';
import ClaimLifecycle from '../components/claims/ClaimLifecycle';
import ClassificationPanel from '../components/claims/ClassificationPanel';
import CommentsSection from '../components/claims/CommentsSection';
import ComplementForm from '../components/claims/ComplementForm';
import HistoryTimeline from '../components/claims/HistoryTimeline';
import LiveIndicator from '../components/claims/LiveIndicator';
import StatusActions from '../components/claims/StatusActions';
import StatusBadge from '../components/claims/StatusBadge';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useToast } from '../components/ui/Toast';
import { claimRef } from '../navigation';
import { formatDateTime, formatDuration } from '../utils/format';

/** Une réponse est un ClaimDetail complet (statut, classement, affectation, complément). */
const isClaimDetail = (value) => value && typeof value === 'object' && Array.isArray(value.history);

function DetailSkeleton() {
  return (
    <SkeletonRegion label="Chargement de la réclamation…" className="space-y-6">
      <div className="space-y-3">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-8 w-96 max-w-full" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <Skeleton className="h-28" />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-56" />
        </div>
        <div className="space-y-6">
          <Skeleton className="h-36" />
          <Skeleton className="h-64" />
        </div>
      </div>
    </SkeletonRegion>
  );
}

/**
 * Détail d'une réclamation (BF8) pour les trois rôles. Les panneaux d'action ne sont affichés
 * que si le rôle et le statut le permettent (claimRules.js) ; le serveur revérifie tout.
 * Retours d'action : toasts (succès / erreur), jamais de bandeau ni de fenêtre du navigateur.
 *
 * En direct (étape R) : flux SSE de la réclamation (useClaimLiveUpdates) ; chaque événement
 * déclenche une relecture SILENCIEUSE du détail par GET /api/claims/{id} (la visibilité reste
 * celle de l'API). Réponse identique → aucun rendu ; réponse plus ancienne qu'une autre déjà
 * appliquée → ignorée (compteur `loadRun`) ; échec d'une relecture alors que la réclamation est
 * affichée → on garde l'affichage (seul un 404 bascule sur « introuvable »).
 */
export default function ClaimDetailPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const location = useLocation();
  const toast = useToast();
  const staff = user.role !== 'CLIENT';
  const validId = /^\d+$/.test(id ?? '');

  const [claim, setClaim] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(!validId);
  const [loadError, setLoadError] = useState(null);
  const [references, setReferences] = useState({ categories: [], services: [], error: null });

  // Message transmis par la page précédente (ex. « Réclamation n° 42 enregistrée ») : affiché une fois.
  const shownNotice = useRef(null);
  useEffect(() => {
    const notice = location.state?.notice;
    if (notice && shownNotice.current !== location.key) {
      shownNotice.current = location.key;
      toast[notice.type === 'error' ? 'error' : 'success'](notice.text);
    }
  }, [location, toast]);

  const loadRun = useRef(0);
  const hasClaim = useRef(false);
  useEffect(() => {
    hasClaim.current = claim !== null;
  }, [claim]);

  const reload = useCallback(async () => {
    if (!validId) return;
    const run = ++loadRun.current;
    try {
      const next = await claimsApi.get(id);
      if (run !== loadRun.current) return; // une réponse plus récente a déjà été appliquée
      // Même contenu → même objet : pas de nouveau rendu (ni de panneau réinitialisé).
      setClaim((previous) => (previous && JSON.stringify(previous) === JSON.stringify(next) ? previous : next));
      setNotFound(false);
      setLoadError(null);
    } catch (err) {
      if (run !== loadRun.current) return;
      if (err.status === 404) setNotFound(true);
      else if (!hasClaim.current) setLoadError(describeError(err));
    } finally {
      if (run === loadRun.current) setLoading(false);
    }
  }, [id, validId]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Référentiels (catégories, services) : lisibles par les agents et les admins seulement.
  useEffect(() => {
    if (!staff) return undefined;
    let cancelled = false;
    Promise.all([claimsApi.listCategories(), claimsApi.listServices()])
      .then(([categories, services]) => !cancelled && setReferences({ categories, services, error: null }))
      .catch((err) => !cancelled && setReferences({ categories: [], services: [], error: describeError(err) }));
    return () => {
      cancelled = true;
    };
  }, [staff]);

  /**
   * Exécute une action et gère le retour de façon uniforme : succès → réclamation mise à jour + toast ;
   * échec → toast d'erreur en français, et rechargement si l'état a pu changer (409) ou si la
   * réclamation n'est plus visible (404). Renvoie l'erreur (pour les erreurs par champ) ou null.
   */
  const perform = useCallback(
    async (action, successText) => {
      try {
        const result = await action();
        if (isClaimDetail(result)) {
          loadRun.current += 1; // une relecture en cours (plus ancienne) ne doit pas l'écraser
          setClaim(result);
        } else {
          await reload();
        }
        toast.success(successText);
        return null;
      } catch (err) {
        toast.error(describeError(err));
        if (err.status === 409 || err.status === 404) await reload();
        return err;
      }
    },
    [reload, toast],
  );

  // Mises à jour en direct, une fois la réclamation affichée (pas pour une réclamation introuvable).
  const liveMode = useClaimLiveUpdates(validId ? id : null, {
    enabled: validId && claim !== null && !notFound,
    onChange: reload,
    onResync: reload,
    onRevoked: reload, // plus visible : la relecture répond 404 → « introuvable »
  });

  if (loading && validId) return <DetailSkeleton />;

  if (notFound) {
    return (
      <div className="rounded-lg border border-line bg-surface shadow-card">
        <EmptyState
          title="Réclamation introuvable"
          action={<Link to="/reclamations" className="btn-primary"><ArrowLeft aria-hidden="true" />Retour à la liste</Link>}
        >
          Cette réclamation n’existe pas ou vous n’y avez pas accès.
        </EmptyState>
        <h1 className="sr-only">Réclamation introuvable</h1>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="rounded-lg border border-line bg-surface shadow-card">
        <ErrorState title="Impossible de charger la réclamation" message={loadError} onRetry={reload} />
      </div>
    );
  }

  const panelKey = `${claim.id}-${claim.updatedAt}-${claim.status}`;
  // Classement IA en attente de décision : Confirmer / Corriger dans le panneau « Classification »,
  // le formulaire de correction n'est ouvert que par « Corriger ».
  const aiReview = canReviewAiClassification(claim, user);
  const showClassification = staff && !aiReview && (canClassifyNew(claim, user) || canCorrectClassification(claim, user));
  const showAssignment = canAssign(claim, user);
  const age = ageOf(claim);

  return (
    <div className="space-y-6">
      {/* En-tête */}
      <div>
        <Link to="/reclamations" className="inline-flex items-center gap-1.5 text-sm text-fg-muted hover:text-fg">
          <ArrowLeft aria-hidden="true" className="size-4" />
          Retour à la liste
        </Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="font-mono text-xs font-medium tracking-wider text-fg-subtle">{claimRef(claim.id)}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-fg sm:text-[1.75rem]">{claim.title}</h1>
          </div>
          <div className="flex items-center gap-2">
            {!staff && isAiClassified(claim) && <AiBadge variant="long" />}
            <StatusBadge status={claim.status} size="lg" />
          </div>
        </div>
        <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-fg-muted">
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock aria-hidden="true" className="size-4 text-fg-subtle" />
            <span>
              {age.label} <strong className="font-semibold text-fg">{formatDuration(age.from, age.to)}</strong>
            </span>
          </span>
          <span>Réclamation n° {claim.id} · créée le {formatDateTime(claim.createdAt)}</span>
          <span>Mise à jour le {formatDateTime(claim.updatedAt)}</span>
          <LiveIndicator mode={liveMode} />
        </p>
      </div>

      {/* Cycle de vie */}
      <section aria-labelledby="cycle-titre" className="card">
        <h2 id="cycle-titre" className="eyebrow mb-5">Cycle de vie</h2>
        <ClaimLifecycle claim={claim} />
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <section className="card" aria-labelledby="description-titre">
            <h2 id="description-titre" className="card-title flex items-center gap-2">
              <FileText aria-hidden="true" className="size-4 text-fg-subtle" />
              Description
            </h2>
            <p className="mt-3 whitespace-pre-line text-[0.9375rem] leading-relaxed text-fg">{claim.description}</p>
            {canAddComplement(claim, user) && <ComplementForm key={`complement-${claim.id}`} claimId={claim.id} onPerform={perform} />}
          </section>

          <CommentsSection claim={claim} user={user} onPerform={perform} />
          <AttachmentsSection claim={claim} onPerform={perform} />
        </div>

        <div className="min-w-0 space-y-6">
          <section className="card" aria-labelledby="infos-titre">
            <h2 id="infos-titre" className="card-title flex items-center gap-2">
              <InfoIcon aria-hidden="true" className="size-4 text-fg-subtle" />
              Informations
            </h2>
            <dl className="mt-3 divide-y divide-line text-sm">
              <Info label="Catégorie" value={claim.category?.name ?? 'Non classée'} />
              <Info label="Service" value={claim.service?.name ?? 'Non attribué'} />
              {staff && (
                <Info
                  label="Agent"
                  value={claim.assignedAgent ? `${claim.assignedAgent.name}${claim.assignedAgent.id === user.id ? ' (vous)' : ''}` : 'Non affectée'}
                />
              )}
              {staff && <Info label="Client" value={claim.clientEmail} />}
            </dl>
          </section>

          {staff && (
            <AiClassificationPanel
              key={`ia-${panelKey}`}
              claim={claim}
              user={user}
              categories={references.categories}
              services={references.services}
              onPerform={perform}
            />
          )}

          <StatusActions key={`statut-${panelKey}`} claim={claim} user={user} onPerform={perform} />

          {references.error && (showClassification || showAssignment || aiReview) && (
            <Alert type="error">Référentiels indisponibles : {references.error}</Alert>
          )}
          {showClassification && (
            <ClassificationPanel
              key={`classement-${panelKey}`}
              claim={claim}
              user={user}
              categories={references.categories}
              services={references.services}
              onPerform={perform}
            />
          )}
          {showAssignment && (
            <AssignmentPanel key={`affectation-${panelKey}`} claim={claim} services={references.services} onPerform={perform} />
          )}

          <section className="card" aria-labelledby="historique-titre">
            <div className="flex items-center justify-between gap-2">
              <h2 id="historique-titre" className="card-title flex items-center gap-2">
                <History aria-hidden="true" className="size-4 text-fg-subtle" />
                Historique
              </h2>
              <button type="button" className="btn-ghost btn-sm" onClick={reload} aria-label="Actualiser la réclamation" title="Actualiser">
                <RefreshCw aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4">
              <HistoryTimeline history={claim.history} currentUser={user} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function Info({ label, value }) {
  return (
    <div className="flex justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium text-fg">{value}</dd>
    </div>
  );
}
