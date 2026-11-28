export function Spinner({ className = 'h-5 w-5' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`}
    />
  );
}

/** Chargement d'ensemble (session en cours de vérification). Les pages utilisent des squelettes (ui/Skeleton). */
export default function PageLoader({ label = 'Chargement…' }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-fg-muted">
      <Spinner className="h-5 w-5 text-accent" />
      <span className="text-sm">{label}</span>
    </div>
  );
}
