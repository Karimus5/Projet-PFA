import {
  ArrowRight,
  CircleCheck,
  ClipboardList,
  FilePlus2,
  Hourglass,
  Inbox,
  ListChecks,
  Sparkles,
  UserCheck,
  Users,
} from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { STATUSES, STATUS_DOTS, STATUS_LABELS } from '../claims/claimRules';
import AiBadge from '../components/claims/AiBadge';
import StatusBadge from '../components/claims/StatusBadge';
import { BarList, SplitBar, StatTile, formatNumber } from '../components/ui/Charts';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useAsync } from '../components/ui/useAsync';
import { aiStats, ownOpenClaims, recentActivity, statusCounts, toConfirmCount, userCounts } from '../dashboard/dashboardData';
import { claimRef } from '../navigation';
import { formatRate, formatRelative } from '../utils/format';

const dateFormatter = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

/* ---------- Briques communes ---------- */

function Panel({ title, id, action, children, className = '' }) {
  return (
    <section aria-labelledby={id} className={`min-w-0 rounded-lg border border-line bg-surface shadow-card ${className}`}>
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 id={id} className="card-title">{title}</h2>
        {action}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}

function PanelLink({ to, children }) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline underline-offset-2">
      {children}
      <ArrowRight aria-hidden="true" className="size-3.5" />
    </Link>
  );
}

/** Contenu d'un bloc selon l'état de son chargement (squelette, erreur + Réessayer, données). */
function Async({ state, skeleton, label, children }) {
  if (state.loading && !state.data) return <SkeletonRegion label={label}>{skeleton}</SkeletonRegion>;
  if (state.error) return <ErrorState compact message={state.error} onRetry={state.reload} />;
  return children(state.data);
}

const tileSkeleton = <Skeleton className="h-[7.25rem]" />;
const barsSkeleton = (
  <div className="space-y-4">
    {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-7" />)}
  </div>
);
const listSkeleton = (
  <div className="space-y-3">
    {[0, 1, 2].map((i) => <Skeleton key={i} className="h-12" />)}
  </div>
);

/** Tuile dont la valeur vient d'un chargement indépendant. */
function AsyncTile({ state, value, ...props }) {
  if (state.loading && !state.data) {
    return <SkeletonRegion label={`Chargement : ${props.label}`}>{tileSkeleton}</SkeletonRegion>;
  }
  return <StatTile {...props} value={state.error ? '—' : value(state.data)} hint={state.error ? 'Indisponible' : props.hint} />;
}

function statusItems(counts, linkable = true) {
  return STATUSES.map((status) => ({
    key: status,
    label: STATUS_LABELS[status],
    value: counts[status] ?? 0,
    dot: STATUS_DOTS[status],
    to: linkable ? `/reclamations?statut=${status}` : undefined,
  }));
}

/** Liste courte de réclamations (lien vers le détail, statut, dernière mise à jour). */
function ClaimRows({ claims, staff }) {
  return (
    <ul className="-mx-5 -my-2 divide-y divide-line">
      {claims.map((claim) => (
        <li key={claim.id}>
          <Link to={`/reclamations/${claim.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-surface-2">
            <span className="w-14 shrink-0 font-mono text-xs text-fg-subtle">{claimRef(claim.id)}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-fg">{claim.title}</span>
              <span className="mt-0.5 flex items-center gap-2 text-xs text-fg-muted">
                <span>Mise à jour {formatRelative(claim.updatedAt)}</span>
                {staff && claim.autoClassified && <AiBadge />}
              </span>
            </span>
            <StatusBadge status={claim.status} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Greeting({ user, subtitle, action }) {
  const firstName = user.name.split(/\s+/)[0];
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="eyebrow first-letter:uppercase">{dateFormatter.format(new Date())}</p>
        <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-fg sm:text-[1.75rem]">Bonjour, {firstName}</h1>
        <p className="mt-1 text-sm text-fg-muted">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

/* ---------- Client ---------- */

function ClientDashboard({ user }) {
  const counts = useAsync(statusCounts, []);
  const recent = useAsync(() => recentActivity(5), []);
  const c = counts.data ?? {};
  const inProgress = (c.NEW ?? 0) + (c.CLASSIFIED ?? 0) + (c.ASSIGNED ?? 0) + (c.IN_PROGRESS ?? 0);
  const total = STATUSES.reduce((sum, s) => sum + (c[s] ?? 0), 0);
  const empty = counts.data && total === 0;

  return (
    <div className="space-y-6">
      <Greeting
        user={user}
        subtitle="Suivez l’avancement de vos réclamations."
        action={(
          <Link to="/reclamations/nouvelle" className="btn-primary">
            <FilePlus2 aria-hidden="true" />
            Nouvelle réclamation
          </Link>
        )}
      />

      {empty ? (
        <div className="rounded-lg border border-line bg-surface shadow-card">
          <EmptyState
            title="Vous n’avez encore soumis aucune réclamation"
            action={<Link to="/reclamations/nouvelle" className="btn-primary"><FilePlus2 aria-hidden="true" />Soumettre une réclamation</Link>}
          >
            Décrivez votre problème : il sera classé et transmis au bon service.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <AsyncTile state={counts} label="En cours de traitement" icon={Hourglass} value={() => inProgress}
              hint="Nouvelles, classées, affectées ou en cours" to="/reclamations" />
            <AsyncTile state={counts} label="À valider par vous" icon={CircleCheck} emphasis={(c.RESOLVED ?? 0) > 0}
              value={(d) => d.RESOLVED} hint="Résolues : clôturez ou rouvrez" to="/reclamations?statut=RESOLVED" testId="tuile-a-valider" />
            <AsyncTile state={counts} label="Clôturées" icon={ListChecks} value={(d) => d.CLOSED} hint="Traitement terminé"
              to="/reclamations?statut=CLOSED" />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
            <Panel id="statuts-titre" title="Mes réclamations par statut" className="lg:col-span-2">
              <Async state={counts} label="Chargement des statuts" skeleton={barsSkeleton}>
                {(data) => <BarList label="Réclamations par statut" items={statusItems(data)} />}
              </Async>
            </Panel>
            <Panel id="activite-titre" title="Dernière activité" className="lg:col-span-3"
              action={<PanelLink to="/reclamations">Tout voir</PanelLink>}>
              <Async state={recent} label="Chargement de l’activité" skeleton={listSkeleton}>
                {(data) => (data.claims.length === 0
                  ? <EmptyState compact title="Aucune activité récente" />
                  : <ClaimRows claims={data.claims} staff={false} />)}
              </Async>
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------- Agent ---------- */

function AgentDashboard({ user }) {
  const toConfirm = useAsync(toConfirmCount, []);
  const counts = useAsync(statusCounts, []);
  const own = useAsync(() => ownOpenClaims(user.id), [user.id]);

  return (
    <div className="space-y-6">
      <Greeting user={user} subtitle="Réclamations de vos services et celles qui vous sont affectées." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <AsyncTile state={toConfirm} label="À confirmer" icon={Sparkles} emphasis={(toConfirm.data ?? 0) > 0}
          value={(n) => n} hint="Classements IA à vérifier" to="/reclamations?aconfirmer=1" testId="tuile-a-confirmer" />
        <AsyncTile state={counts} label="À traiter" icon={Inbox} value={(d) => d.ASSIGNED}
          hint="Affectées, pas encore prises en charge" to="/reclamations?statut=ASSIGNED" testId="tuile-a-traiter" />
        <AsyncTile state={counts} label="En cours" icon={Hourglass} value={(d) => d.IN_PROGRESS}
          hint="Dans vos services" to="/reclamations?statut=IN_PROGRESS" />
        <AsyncTile state={own} label="Affectées à moi" icon={UserCheck}
          value={(d) => (d.capped ? `≥ ${d.claims.length}` : d.claims.length)}
          hint="Affectées à vous (affectées ou en cours)" testId="tuile-mes-ouvertes" />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Panel id="miennes-titre" title="Mes réclamations ouvertes" className="lg:col-span-3"
          action={<PanelLink to="/reclamations?statut=IN_PROGRESS">Liste complète</PanelLink>}>
          <Async state={own} label="Chargement de vos réclamations" skeleton={listSkeleton}>
            {(data) => (data.claims.length === 0 ? (
              <EmptyState compact title="Aucune réclamation ne vous est affectée">
                Les réclamations affectées à votre nom apparaîtront ici.
              </EmptyState>
            ) : (
              <>
                <ClaimRows claims={data.claims.slice(0, 6)} staff />
                {data.capped && (
                  <p className="mt-4 text-xs text-fg-subtle">
                    Compte minimal : l’API ne filtre pas par agent, seules les 100 plus récentes de chaque statut sont lues.
                  </p>
                )}
              </>
            ))}
          </Async>
        </Panel>
        <Panel id="services-titre" title="Mes services par statut" className="lg:col-span-2">
          <Async state={counts} label="Chargement des statuts" skeleton={barsSkeleton}>
            {(data) => <BarList label="Réclamations de vos services par statut" items={statusItems(data)} />}
          </Async>
        </Panel>
      </div>
    </div>
  );
}

/* ---------- Administrateur ---------- */

function AiSummary({ stats }) {
  if (stats.predictions === 0) {
    return <EmptyState compact title="Aucune prédiction pour l’instant">Les indicateurs apparaîtront après les premières soumissions.</EmptyState>;
  }
  return (
    <div className="space-y-5">
      <SplitBar
        label="Issue des prédictions"
        segments={[
          { label: 'Classées automatiquement', value: stats.autoClassified },
          { label: 'Classement manuel', value: stats.sentToManual },
        ]}
      />
      <dl className="grid grid-cols-3 gap-3 border-t border-line pt-4">
        {[
          ['Taux auto.', formatRate(stats.autoClassificationRate)],
          ['Correction', formatRate(stats.correctionRate)],
          ['À vérifier', formatNumber(stats.awaitingReview)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="eyebrow">{label}</dt>
            <dd className="mt-1 font-mono text-lg tabular-nums text-fg">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function AdminDashboard({ user }) {
  const counts = useAsync(statusCounts, []);
  const toConfirm = useAsync(toConfirmCount, []);
  const users = useAsync(userCounts, []);
  const ai = useAsync(aiStats, []);
  const total = counts.data ? STATUSES.reduce((sum, s) => sum + counts.data[s], 0) : null;

  return (
    <div className="space-y-6">
      <Greeting user={user} subtitle="Vue d’ensemble du traitement des réclamations." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <AsyncTile state={counts} label="Nouvelles à classer" icon={ClipboardList} emphasis={(counts.data?.NEW ?? 0) > 0}
          value={(d) => d.NEW} hint="Classement manuel requis" to="/reclamations?statut=NEW" testId="tuile-nouvelles" />
        <AsyncTile state={toConfirm} label="À confirmer" icon={Sparkles} value={(n) => n}
          hint="Classements IA non vérifiés" to="/reclamations?aconfirmer=1" />
        <AsyncTile state={counts} label="Réclamations" icon={Inbox} value={() => total} hint="Tous statuts confondus" to="/reclamations" />
        <AsyncTile state={users} label="Utilisateurs" icon={Users} value={(d) => d.total} to="/admin/utilisateurs" testId="tuile-utilisateurs"
          hint={users.data ? `${users.data.byRole.CLIENT} clients · ${users.data.byRole.AGENT} agents · ${users.data.byRole.ADMIN} admins` : undefined} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <Panel id="repartition-titre" title="Répartition par statut" className="lg:col-span-3"
          action={<PanelLink to="/reclamations">Voir la liste</PanelLink>}>
          <Async state={counts} label="Chargement de la répartition" skeleton={barsSkeleton}>
            {(data) => <BarList label="Réclamations par statut" items={statusItems(data)} />}
          </Async>
        </Panel>
        <Panel id="ia-titre" title="Classement automatique" className="lg:col-span-2"
          action={<PanelLink to="/admin/ia">Détails</PanelLink>}>
          <Async state={ai} label="Chargement des indicateurs IA" skeleton={barsSkeleton}>
            {(stats) => <AiSummary stats={stats} />}
          </Async>
        </Panel>
      </div>
    </div>
  );
}

/**
 * Tableau de bord d'accueil, propre à chaque rôle. Données lues uniquement avec les endpoints
 * existants (voir dashboard/dashboardData.js) ; chaque bloc se charge et échoue indépendamment.
 */
export default function DashboardPage() {
  const { user } = useAuth();
  if (user.role === 'ADMIN') return <AdminDashboard user={user} />;
  if (user.role === 'AGENT') return <AgentDashboard user={user} />;
  return <ClientDashboard user={user} />;
}
