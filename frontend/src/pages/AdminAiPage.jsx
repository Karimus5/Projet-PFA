import { Download, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { claimsApi } from '../api/claimsApi';
import { saveBlob } from '../claims/attachmentRules';
import { describeError } from '../claims/errors';
import { Spinner } from '../components/PageLoader';
import { SplitBar } from '../components/ui/Charts';
import { Skeleton, SkeletonRegion } from '../components/ui/Skeleton';
import { EmptyState, ErrorState } from '../components/ui/States';
import { useToast } from '../components/ui/Toast';
import { formatRate } from '../utils/format';

export { formatRate };


/**
 * Page « Intelligence artificielle » (ADMIN) : indicateurs du classement automatique
 * (GET /api/claims/admin/ai-stats, BF25) et export CSV des confirmations / corrections des agents
 * pour réentraîner le modèle (GET /api/claims/admin/ai-feedback/export, BF20). Le CSV est
 * téléchargé par un appel authentifié (jeton dans l'en-tête, jamais dans une URL).
 */
export default function AdminAiPage() {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [exporting, setExporting] = useState(false);
  const toast = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setStats(await claimsApi.aiStats());
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function exportCsv() {
    setExporting(true);
    try {
      const blob = await claimsApi.exportAiFeedback();
      saveBlob(blob, `ai-feedback-${new Date().toISOString().slice(0, 10)}.csv`);
      toast.success('Export téléchargé.');
    } catch (err) {
      toast.error(`Export impossible : ${describeError(err)}`);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-fg">Intelligence artificielle</h1>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">
            Suivi du classement automatique des réclamations : ce que l’IA classe seule, ce que les agents
            confirment ou corrigent, et ce qui part en classement manuel.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary" onClick={load} disabled={loading}>
            <RefreshCw aria-hidden="true" />
            Actualiser
          </button>
          <button type="button" className="btn-primary" onClick={exportCsv} disabled={exporting}>
            {exporting ? <Spinner className="h-4 w-4" /> : <Download aria-hidden="true" />}
            Exporter les corrections (CSV)
          </button>
        </div>
      </div>

      {loading && !stats ? (
        <SkeletonRegion label="Chargement des indicateurs…" className="grid gap-4 sm:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-32" />)}
        </SkeletonRegion>
      ) : error ? (
        <div className="card p-0">
          <ErrorState title="Indicateurs indisponibles" message={`Indicateurs indisponibles : ${error}`} onRetry={load} />
        </div>
      ) : stats && stats.predictions === 0 ? (
        <div className="card p-0">
          <EmptyState title="Aucune donnée pour l’instant">
            Aucune réclamation n’a encore été soumise au service IA.
            Les indicateurs apparaîtront après les premières soumissions.
          </EmptyState>
        </div>
      ) : stats ? (
        <Indicators stats={stats} />
      ) : null}

      <section className="card text-sm text-fg-muted" aria-labelledby="export-titre">
        <h2 id="export-titre" className="card-title">À propos de l’export</h2>
        <p className="mt-2">
          Une ligne par réclamation confirmée ou corrigée : titre, description, catégorie et service proposés,
          confiance, catégorie et service retenus, décision, version du modèle, rôle de l’auteur et date. Aucune
          adresse e-mail ni identifiant de client ou d’agent. Ce fichier sert à réentraîner le modèle.
        </p>
      </section>
    </div>
  );
}

function Indicators({ stats }) {
  return (
    <div className="space-y-6">
      <section aria-labelledby="volume-titre">
        <h2 id="volume-titre" className="sr-only">Volume</h2>
        <div className="card mb-4">
          <SplitBar
            label="Issue des prédictions"
            segments={[
              { label: 'Classées automatiquement', value: stats.autoClassified },
              { label: 'Classement manuel', value: stats.sentToManual },
            ]}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard label="Prédictions" value={stats.predictions}
            help="Réclamations soumises au service IA lors de leur création." />
          <StatCard label="Classées automatiquement" value={stats.autoClassified}
            help="Confiance suffisante : catégorie et service renseignés sans intervention." />
          <StatCard label="Envoyées en classement manuel" value={stats.sentToManual}
            help="Confiance trop faible, catégorie inconnue ou service IA indisponible." />
        </div>
      </section>

      <section aria-labelledby="retours-titre">
        <h2 id="retours-titre" className="eyebrow mb-3">
          Retours des agents
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <StatCard label="Confirmées" value={stats.confirmed}
            help="Propositions de l’IA validées telles quelles par un agent ou un administrateur." />
          <StatCard label="Corrigées" value={stats.corrected}
            help="Propositions dont la catégorie ou le service a été changé." />
          <StatCard label="En attente de vérification" value={stats.awaitingReview}
            help="Classées automatiquement, ni confirmées ni corrigées pour l’instant." />
        </div>
      </section>

      <section aria-labelledby="taux-titre">
        <h2 id="taux-titre" className="eyebrow mb-3">Taux</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <StatCard label="Taux de classement automatique" value={formatRate(stats.autoClassificationRate)}
            help="Part des prédictions appliquées automatiquement (classées automatiquement ÷ prédictions)."
            rate={stats.autoClassificationRate} />
          <StatCard label="Taux de correction" value={formatRate(stats.correctionRate)}
            help={stats.correctionRate == null
              ? 'Aucune confirmation ni correction pour l’instant.'
              : 'Part des propositions vérifiées qui ont été corrigées (corrigées ÷ (confirmées + corrigées)).'}
            rate={stats.correctionRate} />
        </div>
      </section>

      <section aria-labelledby="causes-titre">
        <h2 id="causes-titre" className="eyebrow mb-3">
          Causes du classement manuel
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Confiance trop faible" value={stats.lowConfidence}
            help="L’IA a hésité : sa proposition n’a pas été retenue." />
          <StatCard label="Catégorie inconnue" value={stats.unknownCategory}
            help="La catégorie proposée n’existe pas dans les référentiels." />
          <StatCard label="Service IA indisponible" value={stats.unavailable}
            help="Service arrêté, trop lent ou en erreur au moment de la soumission." />
        </div>
      </section>
    </div>
  );
}

function StatCard({ label, value, help, rate }) {
  const width = rate == null ? null : Math.max(0, Math.min(100, Number(rate) * 100));
  return (
    <div className="rounded-lg border border-line bg-surface p-5 shadow-card">
      <p className="eyebrow">{label}</p>
      <p className="mt-3 font-mono text-3xl font-medium tabular-nums tracking-tight text-fg">{value ?? '—'}</p>
      {width != null && (
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
          <div className="h-full rounded-full bg-chart-1" style={{ width: `${width}%` }} />
        </div>
      )}
      <p className="mt-2 text-xs text-fg-muted">{help}</p>
    </div>
  );
}

