import { Sparkles } from 'lucide-react';

/**
 * Badge d'une réclamation classée automatiquement par le service IA.
 * variant « short » : « IA » (listes, agents et admins) ; « long » : « Classée automatiquement » (client).
 */
export default function AiBadge({ variant = 'short' }) {
  const long = variant === 'long';
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 font-mono text-[0.6875rem] font-medium uppercase tracking-wide text-accent-soft-fg"
      title="Catégorie et service proposés automatiquement par l’IA"
      aria-label={long ? undefined : 'Classée automatiquement par l’IA'}
    >
      <Sparkles aria-hidden="true" className="size-3" />
      {long ? <span className="normal-case tracking-normal font-sans">Classée automatiquement</span> : 'IA'}
    </span>
  );
}
