import { RefreshCw, TriangleAlert } from 'lucide-react';

/** Illustration légère (SVG en ligne, sans image) : une pile de fiches vide. */
function EmptyIllustration() {
  return (
    <svg viewBox="0 0 120 88" className="h-20 w-28" aria-hidden="true" focusable="false">
      <rect x="22" y="14" width="76" height="56" rx="6" className="fill-surface-2 stroke-line-strong" strokeWidth="1.5" />
      <rect x="14" y="22" width="76" height="56" rx="6" className="fill-surface stroke-line-strong" strokeWidth="1.5" />
      <rect x="24" y="34" width="34" height="5" rx="2.5" className="fill-surface-3" />
      <rect x="24" y="45" width="52" height="4" rx="2" className="fill-surface-3" />
      <rect x="24" y="54" width="42" height="4" rx="2" className="fill-surface-3" />
      <circle cx="94" cy="66" r="14" className="fill-accent-soft stroke-accent" strokeWidth="1.5" />
      <path d="m88.5 66 4 4 7-8" fill="none" className="stroke-accent" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** État vide illustré, avec une action proposée facultative (lien ou bouton passé en `action`). */
export function EmptyState({ title, children, action, compact = false }) {
  return (
    <div className={`flex flex-col items-center text-center ${compact ? 'px-4 py-8' : 'px-6 py-14'}`}>
      {!compact && <EmptyIllustration />}
      <p className={`${compact ? '' : 'mt-4'} text-sm font-medium text-fg`}>{title}</p>
      {children && <p className="mt-1 max-w-sm text-sm text-fg-muted">{children}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** État d'erreur de chargement avec « Réessayer ». */
export function ErrorState({ title = 'Chargement impossible', message, onRetry, compact = false }) {
  return (
    <div role="alert" className={`flex flex-col items-center text-center ${compact ? 'px-4 py-6' : 'px-6 py-12'}`}>
      <span className="flex size-10 items-center justify-center rounded-full bg-danger-soft text-danger">
        <TriangleAlert aria-hidden="true" className="size-5" />
      </span>
      <p className="mt-3 text-sm font-medium text-fg">{title}</p>
      {message && <p className="mt-1 max-w-md text-sm text-fg-muted">{message}</p>}
      {onRetry && (
        <button type="button" className="btn-secondary mt-4" onClick={onRetry}>
          <RefreshCw aria-hidden="true" />
          Réessayer
        </button>
      )}
    </div>
  );
}
