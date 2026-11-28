/** Initiales d'un nom : « Camille Client » → « CC », « Système » → « S ». */
export function initials(name) {
  const words = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters = words.length === 1 ? words[0].slice(0, 1) : words[0][0] + words[words.length - 1][0];
  return letters.toUpperCase();
}

const TONES = {
  CLIENT: 'bg-sky-100 text-sky-800 dark:bg-sky-400/15 dark:text-sky-200',
  AGENT: 'bg-amber-100 text-amber-900 dark:bg-amber-400/15 dark:text-amber-200',
  ADMIN: 'bg-violet-100 text-violet-800 dark:bg-violet-400/15 dark:text-violet-200',
  SYSTEM: 'bg-accent-soft text-accent-soft-fg',
  SELF: 'bg-accent text-accent-fg',
};

const SIZES = { sm: 'size-7 text-[0.6875rem]', md: 'size-8 text-xs', lg: 'size-10 text-sm' };

/**
 * Pastille ronde avec initiales, teintée selon le rôle (SYSTEM = sarcelle, SELF = soi-même).
 * Décorative : le nom est toujours écrit à côté.
 */
export default function Avatar({ name, tone = 'CLIENT', size = 'md', className = '' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ${SIZES[size]} ${TONES[tone] ?? TONES.CLIENT} ${className}`}
    >
      {initials(name)}
    </span>
  );
}
