import { STATUS_DOTS, STATUS_LABELS } from '../../claims/claimRules';

/** Badge de statut : pastille colorée + libellé (la couleur n'est jamais seule à porter le sens). */
export default function StatusBadge({ status, size = 'md' }) {
  const sizes = size === 'lg' ? 'px-2.5 py-1 text-sm' : 'px-2 py-0.5 text-xs';
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-surface-2 font-medium text-fg ${sizes}`}>
      <span aria-hidden="true" className={`size-1.5 shrink-0 rounded-full ${STATUS_DOTS[status] ?? 'bg-zinc-400'}`} />
      {STATUS_LABELS[status] ?? status}
    </span>
  );
}
