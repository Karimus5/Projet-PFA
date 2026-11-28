/**
 * Squelettes de chargement : blocs gris animés qui reprennent la forme du contenu attendu.
 * Le conteneur annonce « Chargement… » aux lecteurs d'écran (role="status") ; les blocs sont décoratifs.
 */
export function Skeleton({ className = '' }) {
  return <span aria-hidden="true" className={`block animate-pulse rounded-md bg-surface-3 ${className}`} />;
}

export function SkeletonRegion({ label = 'Chargement…', className = '', children }) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Page générique : titre + quelques cartes (chargement d'une route différée). */
export function PageSkeleton({ label = 'Chargement de la page…' }) {
  return (
    <SkeletonRegion label={label} className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-7 w-72 max-w-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}
      </div>
      <Skeleton className="h-64" />
    </SkeletonRegion>
  );
}

/** Lignes d'une liste (tableau ou cartes). */
export function ListSkeleton({ rows = 5, label = 'Chargement de la liste…' }) {
  return (
    <SkeletonRegion label={label} className="divide-y divide-line">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-5 py-4">
          <Skeleton className="h-4 w-14" />
          <Skeleton className="h-4 flex-1" />
          <Skeleton className="hidden h-5 w-20 rounded-full sm:block" />
          <Skeleton className="hidden h-4 w-24 md:block" />
        </div>
      ))}
    </SkeletonRegion>
  );
}
