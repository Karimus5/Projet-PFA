import { ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Pagination « Précédente / Suivante » (page numérotée à partir de 0 côté API).
 * noun : nom compté (« réclamation » par défaut, pluriel en « s »).
 */
export default function Pagination({ page, totalPages, totalElements, onChange, disabled, noun = 'réclamation' }) {
  const count = `${totalElements} ${noun}${totalElements > 1 ? 's' : ''}`;
  if (totalPages <= 1) {
    return totalElements > 0 ? <p className="font-mono text-xs text-fg-subtle">{count}</p> : null;
  }
  return (
    <nav className="flex flex-wrap items-center justify-between gap-3 text-sm" aria-label="Pagination">
      <p className="font-mono text-xs text-fg-subtle">
        Page {page + 1} sur {totalPages} · {count}
      </p>
      <div className="flex gap-2">
        <button type="button" className="btn-secondary" disabled={disabled || page <= 0} onClick={() => onChange(page - 1)}>
          <ChevronLeft aria-hidden="true" />
          Précédente
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={disabled || page >= totalPages - 1}
          onClick={() => onChange(page + 1)}
        >
          Suivante
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
    </nav>
  );
}
