import { CalendarRange, DatabaseZap, Download, RefreshCw, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { statsApi } from '../api/statsApi';
import { saveBlob } from '../claims/attachmentRules';
import { STATUSES, STATUS_DOTS, STATUS_LABELS } from '../claims/claimRules';
import { describeError } from '../claims/errors';
import { Spinner } from '../components/PageLoader';
import { BarList, ColumnChart, formatNumber } from '../components/ui/Charts';
import { useConfirm } from '../components/ui/ConfirmDialog';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useToast } from '../components/ui/Toast';
import { excelCsvBlob } from '../stats/excelCsv';
import { CUSTOM, MAX_DATE, MIN_DATE, PRESETS, formatDay, formatShortDay, readPeriod, validateCustom } from '../stats/period';
import { formatRate } from '../utils/format';

const hours = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Délai en heures, une décimale (« 12,5 h ») ; null (aucune réclamation mesurable) → « — », jamais 0. */
export function formatHours(value) {
  return value == null ? '—' : `${hours.format(value)} h`;
}

/** Statuts affichés dans la charge des agents (une réclamation affectée a forcément l'un d'eux). */
const AGENT_STATUSES = ['ASSIGNED', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];

/**
 * Nom de l'agent suivi de son numéro (agentId renvoyé par l'API) : deux agents de même nom restent
 * distincts. Nom inconnu → « Agent n° 23 ».
 */
const agentLabel = (agent) => (agent.agentName ? `${agent.agentName} (n° ${agent.agentId})` : `Agent n° ${agent.agentId}`);

/** Actif : au moins une réclamation créée sur la période (agent actuel) ou une réclamation ouverte. */
const isActiveAgent = (agent) => agent.assigned > 0 || agent.openNow > 0;

/**
 * Page « Statistiques » (ADMIN, étape 9b, BF24-BF26) : uniquement les endpoints du stats-service
 * (api/statsApi.js). Période dans l'adresse (stats/period.js) ; les quatre blocs sont relus
 * ensemble à chaque changement. Export CSV par appel authentifié (Blob), adapté à Excel
 * (stats/excelCsv.js). Resynchronisation après confirmation, puis relecture des chiffres.
 * Les indicateurs du classement IA restent sur /admin/ia (pas de doublon).
 */
export default function AdminStatsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const period = readPeriod(searchParams);
  const valid = Object.keys(period.errors).length === 0;
  const { from, to, granularity } = period;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [resync, setResync] = useState({ running: false, result: null, error: null });
  const [showTable, setShowTable] = useState(false);
  const run = useRef(0);
  const toast = useToast();
  const confirm = useConfirm();

  const load = useCallback(async () => {
    if (!valid) {
      setLoading(false);
      return;
    }
    const current = ++run.current;
    setLoading(true);
    setError(null);
    try {
      const params = { from, to };
      const [overview, breakdown, timeline, agents] = await Promise.all([
        statsApi.overview(params),
        statsApi.breakdown(params),
        statsApi.timeline({ ...params, granularity }),
        statsApi.agents(params),
      ]);
      if (current === run.current) setData({ overview, breakdown, timeline, agents, from, to });
    } catch (err) {
      if (current === run.current) setError(describeError(err));
    } finally {
      if (current === run.current) setLoading(false);
    }
  }, [valid, from, to, granularity]);

  useEffect(() => {
    load();
  }, [load]);

  function changePeriod(next) {
    const params = new URLSearchParams(searchParams);
    params.set('periode', next.preset);
    if (next.preset === CUSTOM) {
      params.set('du', next.from);
      params.set('au', next.to);
    } else {
      params.delete('du');
      params.delete('au');
    }
    setSearchParams(params);
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const blob = await excelCsvBlob(await statsApi.exportCsv({ from, to }));
      saveBlob(blob, `statistiques-${from}-au-${to}.csv`);
      toast.success('Export téléchargé.');
    } catch (err) {
      toast.error(`Export impossible : ${describeError(err)}`);
    } finally {
      setExporting(false);
    }
  }

  async function startResync() {
    const ok = await confirm({
      title: 'Resynchroniser les statistiques ?',
      message: 'Le service de statistiques va relire l’état actuel de toutes les réclamations dans le service de '
        + 'réclamations et corriger d’éventuels écarts (événement perdu, service arrêté…). Aucune réclamation n’est '
        + 'modifiée et personne n’est notifié. L’opération peut prendre quelques secondes.',
      confirmLabel: 'Resynchroniser',
      tone: 'default',
    });
    if (!ok) return;
    setResync({ running: true, result: null, error: null });
    try {
      const result = await statsApi.resync();
      setResync({ running: false, result, error: null });
      toast.success(`Resynchronisation terminée : ${resyncSummary(result)}.`);
      load();
    } catch (err) {
      const message = describeError(err);
      setResync({ running: false, result: null, error: message });
      toast.error(`Resynchronisation impossible : ${message}`);
    }
  }

  const shown = data;
  const empty = shown && shown.overview.total === 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Statistiques</h1>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">
            Volume, délais de traitement et répartition des réclamations, et charge actuelle des agents.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={load} disabled={loading || !valid}>
            <RefreshCw aria-hidden="true" />
            Actualiser
          </button>
          <button type="button" className="btn-secondary" onClick={startResync} disabled={resync.running}>
            {resync.running ? <Spinner className="h-4 w-4" /> : <DatabaseZap aria-hidden="true" />}
            Resynchroniser
          </button>
          <button type="button" className="btn-primary" onClick={exportCsv} disabled={exporting || !valid}>
            {exporting ? <Spinner className="h-4 w-4" /> : <Download aria-hidden="true" />}
            Exporter les statistiques (CSV)
          </button>
        </div>
      </div>

      <PeriodFilter period={period} onChange={changePeriod} />

      <ResyncStatus state={resync} />

      {!valid ? null : loading && !shown ? (
        <StatsSkeleton />
      ) : error ? (
        <div className="card p-0">
          <ErrorState title="Statistiques indisponibles" message={`Statistiques indisponibles : ${error}`} onRetry={load} />
        </div>
      ) : shown ? (
        <div className={`space-y-6 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          {empty ? (
            <div className="card p-0">
              <EmptyState title="Aucune donnée sur cette période">
                Aucune réclamation n’a été créée {period.preset === CUSTOM ? 'sur cette période' : `sur les ${period.label}`}.
                Choisissez une autre période, ou resynchronisez si des réclamations existent déjà.
              </EmptyState>
            </div>
          ) : (
            <>
              <Overview overview={shown.overview} />
              <Breakdown breakdown={shown.breakdown} />
              <Timeline timeline={shown.timeline} showTable={showTable} onToggleTable={() => setShowTable((v) => !v)} />
            </>
          )}
          <Agents agents={shown.agents.agents} />
        </div>
      ) : null}

      <section className="card text-sm text-fg-muted" aria-labelledby="export-titre">
        <h2 id="export-titre" className="card-title">À propos de l’export et des chiffres</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>
            L’export CSV reprend la période choisie : vue d’ensemble, répartitions et charge des agents. Il désigne les
            agents par leur <strong className="font-medium text-fg">numéro</strong> (« Agent n° 12 »), sans nom ni
            adresse e-mail. Le fichier est prévu pour Excel (séparateur point-virgule, décimales à virgule).
          </li>
          <li>
            Les statistiques sont tenues à jour par les événements du service de réclamations. Si un chiffre semble
            décalé (service arrêté pendant une action), utilisez « Resynchroniser ».
          </li>
        </ul>
        <p className="mt-3">
          <Link to="/admin/ia" className="link inline-flex items-center gap-1.5">
            <Sparkles aria-hidden="true" className="size-4" />
            Détail du classement automatique : page Intelligence artificielle
          </Link>
        </p>
      </section>
    </div>
  );
}

function resyncSummary(result) {
  return `${formatNumber(result.claims)} réclamation${result.claims > 1 ? 's' : ''} lue${result.claims > 1 ? 's' : ''}, `
    + `${formatNumber(result.created)} créée${result.created > 1 ? 's' : ''}, `
    + `${formatNumber(result.updated)} corrigée${result.updated > 1 ? 's' : ''}`;
}

// --- Période ------------------------------------------------------------------------------------

function PeriodFilter({ period, onChange }) {
  const custom = period.preset === CUSTOM;
  const [draft, setDraft] = useState({ du: period.from, au: period.to });
  const [errors, setErrors] = useState(period.errors);
  const ids = { du: useId(), au: useId(), duError: useId(), auError: useId() };

  // L'adresse change (Précédent, autre préréglage) : le formulaire la suit.
  useEffect(() => {
    setDraft({ du: period.from, au: period.to });
    setErrors(period.errors);
  }, [period.from, period.to, period.preset]);

  function apply(event) {
    event.preventDefault();
    const found = validateCustom(draft.du, draft.au);
    setErrors(found);
    if (Object.keys(found).length === 0) onChange({ preset: CUSTOM, from: draft.du, to: draft.au });
  }

  return (
    <section className="card space-y-4" aria-labelledby="periode-titre">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="periode-titre" className="flex items-center gap-2 text-sm font-medium text-fg">
          <CalendarRange aria-hidden="true" className="size-4 text-fg-subtle" />
          Période
        </h2>
        <div role="group" aria-label="Choisir la période" className="flex flex-wrap gap-1 rounded-md border border-line bg-surface-2 p-1">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={period.preset === preset.id}
              onClick={() => onChange({ preset: preset.id })}
              className={segment(period.preset === preset.id)}
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={custom}
            onClick={() => onChange({ preset: CUSTOM, from: period.from || '', to: period.to || '' })}
            className={segment(custom)}
          >
            Personnalisée
          </button>
        </div>
      </div>

      {custom && (
        <form onSubmit={apply} noValidate className="flex flex-wrap items-start gap-3">
          {[['du', 'Du'], ['au', 'Au']].map(([name, text]) => (
            <div key={name} className="min-w-40 flex-1 sm:flex-none">
              <label htmlFor={ids[name]} className="label">{text}</label>
              <input
                id={ids[name]}
                type="date"
                className="input"
                min={MIN_DATE}
                max={MAX_DATE}
                value={draft[name]}
                aria-invalid={errors[name] ? 'true' : undefined}
                aria-describedby={errors[name] ? ids[`${name}Error`] : undefined}
                onChange={(e) => setDraft((d) => ({ ...d, [name]: e.target.value }))}
              />
              {errors[name] && <p id={ids[`${name}Error`]} className="mt-1 text-xs text-danger">{errors[name]}</p>}
            </div>
          ))}
          <button type="submit" className="btn-secondary sm:mt-6">Appliquer</button>
        </form>
      )}

      {Object.keys(period.errors).length === 0 && (
        <p className="text-sm text-fg-muted">
          Réclamations <strong className="font-medium text-fg">créées</strong> du{' '}
          <span className="font-mono">{formatDay(period.from)}</span> au <span className="font-mono">{formatDay(period.to)}</span>{' '}
          inclus (sauf la charge actuelle des agents, toutes périodes confondues).
        </p>
      )}
    </section>
  );
}

function segment(active) {
  return `rounded px-3 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
    active ? 'bg-surface text-fg shadow-card' : 'text-fg-muted hover:text-fg'
  }`;
}

// --- Resynchronisation ----------------------------------------------------------------------------

function ResyncStatus({ state }) {
  if (state.running) {
    return (
      <div role="status" className="flex items-center gap-3 rounded-lg border border-line bg-surface-2 px-4 py-3 text-sm text-fg">
        <Spinner className="h-4 w-4" />
        Resynchronisation en cours : lecture des réclamations du service de réclamations…
      </div>
    );
  }
  if (state.error) {
    return (
      <div role="alert" className="rounded-lg border border-danger/40 bg-danger-soft px-4 py-3 text-sm text-fg">
        <p className="font-medium">Resynchronisation impossible</p>
        <p className="mt-0.5 text-fg-muted">{state.error} Les chiffres affichés n’ont pas changé ; réessayez plus tard.</p>
      </div>
    );
  }
  if (state.result) {
    const r = state.result;
    return (
      <div role="status" className="rounded-lg border border-line bg-surface px-4 py-3 text-sm text-fg shadow-card">
        <p className="font-medium">Resynchronisation terminée</p>
        <p className="mt-0.5 text-fg-muted">
          {formatNumber(r.claims)} réclamation{r.claims > 1 ? 's' : ''} lue{r.claims > 1 ? 's' : ''} :{' '}
          <span className="font-mono text-fg">{formatNumber(r.created)}</span> créée{r.created > 1 ? 's' : ''},{' '}
          <span className="font-mono text-fg">{formatNumber(r.updated)}</span> corrigée{r.updated > 1 ? 's' : ''},{' '}
          <span className="font-mono text-fg">{formatNumber(r.unchanged)}</span> déjà à jour
          {r.durationMs != null && <> ({hours.format(r.durationMs / 1000)} s)</>}. Les chiffres ont été actualisés.
        </p>
      </div>
    );
  }
  return null;
}

// --- Blocs ----------------------------------------------------------------------------------------

function StatsSkeleton() {
  return (
    <SkeletonRegion label="Chargement des statistiques…" className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-32" />)}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-56" />)}
      </div>
      <Skeleton className="h-64" />
    </SkeletonRegion>
  );
}

function StatCard({ label, value, help, testId }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-5 shadow-card">
      <p className="eyebrow">{label}</p>
      <p data-testid={testId} className="mt-3 font-mono text-3xl font-medium tabular-nums tracking-tight text-fg">{value}</p>
      <p className="mt-2 text-xs text-fg-muted">{help}</p>
    </div>
  );
}

const plural = (n, word) => `${formatNumber(n)} ${word}${n > 1 ? 's' : ''}`;

function Overview({ overview: o }) {
  return (
    <section aria-labelledby="indicateurs-titre">
      <h2 id="indicateurs-titre" className="eyebrow mb-3">Indicateurs</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total" value={formatNumber(o.total)} testId="stat-total"
          help="Réclamations créées sur la période." />
        <StatCard label="Ouvertes" value={formatNumber(o.open)} testId="stat-open"
          help="À traiter : nouvelles, classées, affectées ou en cours." />
        <StatCard label="Résolues" value={formatNumber(o.resolved)} testId="stat-resolved"
          help="Au statut « Résolue », en attente de clôture par le client." />
        <StatCard label="Clôturées" value={formatNumber(o.closed)} testId="stat-closed"
          help="Résolution acceptée et clôturée par le client." />
        <StatCard label="Rejetées" value={formatNumber(o.rejected)} testId="stat-rejected"
          help="Refusées par un administrateur lors du tri." />
        <StatCard label="Taux de résolution" value={formatRate(o.resolutionRate)} testId="stat-rate"
          help="(Résolues + clôturées) ÷ total des réclamations de la période." />
        <StatCard label="Délai moyen de prise en charge" value={formatHours(o.averageTakeChargeHours)} testId="stat-take-charge"
          help={o.averageTakeChargeHours == null
            ? 'Aucune réclamation passée « En cours » : délai non calculable.'
            : `De la création au premier passage « En cours », en heures (sur ${plural(o.takeChargeSample, 'réclamation')}).`} />
        <StatCard label="Délai moyen de résolution" value={formatHours(o.averageResolutionHours)} testId="stat-resolution"
          help={o.averageResolutionHours == null
            ? 'Aucune réclamation résolue ou clôturée : délai non calculable.'
            : `De la création à la dernière résolution (réclamations résolues ou clôturées), en heures (sur ${plural(o.resolutionSample, 'réclamation')}).`} />
      </div>
    </section>
  );
}

function Breakdown({ breakdown }) {
  const counts = Object.fromEntries(breakdown.byStatus.map((s) => [s.status, s.count]));
  const statusItems = STATUSES.filter((s) => s in counts).map((s) => ({
    key: s, label: STATUS_LABELS[s] ?? s, value: counts[s], dot: STATUS_DOTS[s],
  }));
  const groups = (list) => list.map((g) => ({ key: g.id ?? 'aucun', label: g.name, value: g.count }));
  return (
    <section aria-labelledby="repartition-titre">
      <h2 id="repartition-titre" className="eyebrow mb-3">Répartition</h2>
      <div className="grid gap-4 lg:grid-cols-3">
        <ChartCard title="Par statut (statut actuel)">
          <BarList label="Réclamations par statut" items={statusItems} />
        </ChartCard>
        <ChartCard title="Par catégorie">
          {breakdown.byCategory.length ? <BarList label="Réclamations par catégorie" items={groups(breakdown.byCategory)} />
            : <p className="text-sm text-fg-muted">Aucune.</p>}
        </ChartCard>
        <ChartCard title="Par service">
          {breakdown.byService.length ? <BarList label="Réclamations par service" items={groups(breakdown.byService)} />
            : <p className="text-sm text-fg-muted">Aucune.</p>}
        </ChartCard>
      </div>
    </section>
  );
}

function ChartCard({ title, children, action }) {
  const id = useId();
  return (
    <section className="card" aria-labelledby={id}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="card-title">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Timeline({ timeline, showTable, onToggleTable }) {
  const weekly = timeline.granularity === 'week';
  const points = timeline.points.map((p) => ({
    key: p.start,
    label: weekly ? `sem. du ${formatShortDay(p.start)}` : formatShortDay(p.start),
    values: [p.created, p.resolved],
  }));
  return (
    <ChartCard
      title={`Évolution ${weekly ? 'par semaine' : 'par jour'}`}
      action={(
        <button type="button" className="btn-ghost btn-sm" aria-pressed={showTable} onClick={onToggleTable}>
          {showTable ? 'Masquer le tableau' : 'Afficher le tableau'}
        </button>
      )}
    >
      <ColumnChart
        points={points}
        series={['Créées', 'Résolues']}
        caption={`Réclamations créées et résolues ${weekly ? 'par semaine' : 'par jour'}`}
        columnHeader={weekly ? 'Semaine' : 'Jour'}
        showTable={showTable}
      />
      <p className="mt-3 text-xs text-fg-muted">
        Créées : à leur date de création. Résolues : à la date de leur dernière résolution, pour les réclamations
        aujourd’hui résolues ou clôturées (une réclamation rouverte n’est plus comptée).
        {weekly && ' Semaines du lundi au dimanche.'}
      </p>
    </ChartCard>
  );
}

const th = 'px-4 py-2.5 text-left text-xs font-medium text-fg-muted';
const td = 'px-4 py-3 align-middle max-md:p-0';

function Agents({ agents }) {
  const [showInactive, setShowInactive] = useState(false);
  const checkboxId = useId();
  const rows = showInactive ? agents : agents.filter(isActiveAgent);
  const hidden = agents.length - rows.length;
  const withOpen = agents.filter((agent) => agent.openNow > 0);
  const chartAgents = showInactive ? agents : withOpen;
  const chartHidden = agents.length - chartAgents.length;

  return (
    <section aria-labelledby="agents-titre" className="space-y-4">
      <div>
        <h2 id="agents-titre" className="eyebrow">Charge des agents</h2>
        <p className="mt-1.5 max-w-3xl text-sm text-fg-muted">
          Cet indicateur sert à <strong className="font-medium text-fg">répartir la charge</strong> entre les agents,
          pas à les classer. Chaque réclamation compte pour son agent actuel (après une réaffectation, pour le nouvel
          agent). La colonne « Ouvertes actuellement » (affectées ou en cours) <strong className="font-medium text-fg">ignore
          le filtre de période</strong> ; les autres colonnes portent sur les réclamations créées sur la période.
        </p>
      </div>

      {agents.length === 0 ? (
        <div className="card p-0">
          <EmptyState compact title="Aucun agent concerné">
            Aucune réclamation de la période n’est affectée, et aucun agent n’a de réclamation ouverte.
          </EmptyState>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <label htmlFor={checkboxId} className="flex items-center gap-2 text-fg">
              <input
                id={checkboxId}
                type="checkbox"
                className="size-4 accent-[var(--accent)]"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
              />
              Afficher aussi les agents inactifs
            </label>
            {!showInactive && (
              <span className="text-fg-muted" data-testid="agents-hidden">
                {hidden === 0 ? 'Aucun agent masqué' : `${formatNumber(hidden)} agent${hidden > 1 ? 's' : ''} masqué${hidden > 1 ? 's' : ''}`}
              </span>
            )}
            <span className="w-full text-xs text-fg-muted">
              Inactif : aucune réclamation créée sur la période et aucune réclamation ouverte actuellement.
            </span>
          </div>
          <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
            {rows.length === 0 ? (
              <div className="card p-0">
                <EmptyState compact title="Tous les agents sont inactifs">
                  Aucun agent n’a de réclamation sur la période ni de réclamation ouverte.
                </EmptyState>
              </div>
            ) : (
              <div className="overflow-hidden rounded-lg border border-line bg-surface shadow-card max-md:border-0 max-md:bg-transparent max-md:shadow-none">
                <table role="table" className="w-full text-sm max-md:block">
                  <caption className="sr-only">Charge des agents</caption>
                  <thead role="rowgroup" className="border-b border-line bg-surface-2 max-md:sr-only">
                    <tr role="row">
                      <th role="columnheader" scope="col" className={th}>Agent</th>
                      <th role="columnheader" scope="col" className={`${th} text-right`}>Affectées (période)</th>
                      {AGENT_STATUSES.map((s) => (
                        <th key={s} role="columnheader" scope="col" className={`${th} text-right`}>{STATUS_LABELS[s]}</th>
                      ))}
                      <th role="columnheader" scope="col" className={`${th} text-right`}>Ouvertes actuellement</th>
                      <th role="columnheader" scope="col" className={`${th} text-right`}>Délai moyen de résolution</th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup" className="divide-y divide-line max-md:block max-md:space-y-3 max-md:divide-y-0">
                    {rows.map((agent) => (
                      <tr key={agent.agentId} role="row"
                        className="max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:rounded-lg max-md:border max-md:border-line max-md:bg-surface max-md:p-4 max-md:shadow-card">
                        <th role="rowheader" scope="row" className={`${td} text-left font-medium text-fg max-md:col-span-2`}>
                          {agentLabel(agent)}
                        </th>
                        <Cell label="Affectées (période)" value={formatNumber(agent.assigned)} />
                        {AGENT_STATUSES.map((s) => (
                          <Cell key={s} label={STATUS_LABELS[s]} value={formatNumber(agent.byStatus?.[s] ?? 0)} />
                        ))}
                        <Cell label="Ouvertes actuellement" value={formatNumber(agent.openNow)} strong />
                        <Cell label="Délai moyen de résolution" value={formatHours(agent.averageResolutionHours)} />
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <ChartCard title="Ouvertes actuellement">
              {chartAgents.length === 0 ? (
                <p className="text-sm text-fg-muted">Aucun agent n’a de réclamation ouverte.</p>
              ) : (
                <BarList
                  label="Réclamations ouvertes actuellement par agent (toutes périodes)"
                  items={chartAgents.map((agent) => ({ key: agent.agentId, label: agentLabel(agent), value: agent.openNow }))}
                />
              )}
              <p className="mt-3 text-xs text-fg-muted">
                Affectées ou en cours, toutes périodes confondues.
                {!showInactive && chartHidden > 0
                  && ` ${formatNumber(chartHidden)} agent${chartHidden > 1 ? 's' : ''} sans réclamation ouverte masqué${chartHidden > 1 ? 's' : ''}.`}
              </p>
            </ChartCard>
          </div>
        </>
      )}
    </section>
  );
}

function Cell({ label, value, strong = false }) {
  return (
    <td role="cell" className={`${td} text-right font-mono tabular-nums max-md:flex max-md:items-baseline max-md:justify-between max-md:gap-2 ${strong ? 'font-semibold text-fg' : 'text-fg'}`}>
      <span className="font-sans text-xs text-fg-muted md:hidden">{label}</span>
      {value}
    </td>
  );
}
