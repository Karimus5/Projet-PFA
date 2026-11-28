import { Ban, Check } from 'lucide-react';
import { STATUS_LABELS } from '../../claims/claimRules';
import { lifecycleOf } from '../../claims/lifecycle';
import { formatDate, formatDateTime } from '../../utils/format';

const STATE_TEXT = { done: 'étape franchie', current: 'étape actuelle', upcoming: 'étape à venir' };

/**
 * Barre de progression du cycle de vie : Nouvelle, Classée, Affectée, En cours, Résolue, Clôturée.
 * Étape actuelle mise en avant (aria-current="step") ; chaque étape franchie porte sa date.
 * Rejet : bandeau à part, les étapes suivantes restent grisées.
 */
export default function ClaimLifecycle({ claim }) {
  const { steps, rejected, rejectedAt } = lifecycleOf(claim);

  return (
    <div>
      <ol aria-label="Cycle de vie de la réclamation" className="grid grid-cols-6">
        {steps.map((step, index) => {
          const done = step.state === 'done';
          const current = step.state === 'current';
          const next = steps[index + 1];
          const lineActive = next && next.state !== 'upcoming';
          return (
            <li
              key={step.status}
              aria-current={current ? 'step' : undefined}
              className="relative flex flex-col items-center text-center"
            >
              {/* Segment vers l'étape suivante */}
              {next && (
                <span
                  aria-hidden="true"
                  className={`absolute left-1/2 top-3.5 h-0.5 w-full ${lineActive ? 'bg-accent' : 'bg-line'}`}
                />
              )}
              <span
                aria-hidden="true"
                className={`relative z-10 flex size-7 items-center justify-center rounded-full font-mono text-xs font-medium transition-colors ${
                  done
                    ? 'bg-accent text-accent-fg'
                    : current
                      ? 'border-2 border-accent bg-surface text-accent ring-4 ring-accent/15'
                      : 'border border-line-strong bg-surface text-fg-subtle'
                }`}
              >
                {done ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}
              </span>
              <span className={`mt-2 text-[0.6875rem] leading-tight sm:text-xs ${current ? 'font-semibold text-fg' : done ? 'text-fg' : 'text-fg-subtle'}`}>
                {STATUS_LABELS[step.status]}
              </span>
              <span className="sr-only"> : {STATE_TEXT[step.state]}{step.reachedAt ? `, le ${formatDateTime(step.reachedAt)}` : ''}</span>
              {step.reachedAt && (
                <span aria-hidden="true" className="mt-0.5 hidden font-mono text-[0.625rem] text-fg-subtle sm:block">
                  {formatDate(step.reachedAt).replace(/ \d{4}$/, '')}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      {rejected && (
        <p role="note" className="mt-4 flex items-center gap-2 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-fg">
          <Ban aria-hidden="true" className="size-4 shrink-0 text-danger" />
          <span>
            <strong className="font-semibold">Réclamation rejetée</strong>
            {rejectedAt && <> le {formatDateTime(rejectedAt)}</>} : le cycle s’est arrêté avant le classement.
          </span>
        </p>
      )}
    </div>
  );
}
