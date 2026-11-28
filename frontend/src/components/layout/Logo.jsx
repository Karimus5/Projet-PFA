/**
 * Logo : bulle de réclamation + coche (réclamation traitée). Même dessin que public/favicon.svg.
 * `tone="sidebar"` pour le menu latéral (toujours sombre), sinon couleurs du thème.
 */
export function LogoMark({ className = 'size-8' }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <rect width="32" height="32" rx="7" fill="#0f766e" />
      <path
        d="M9 9.5h14a1.5 1.5 0 0 1 1.5 1.5v8.5a1.5 1.5 0 0 1-1.5 1.5h-7.2L11 24.5V21H9a1.5 1.5 0 0 1-1.5-1.5V11A1.5 1.5 0 0 1 9 9.5Z"
        fill="none" stroke="#fff" strokeWidth="2" strokeLinejoin="round"
      />
      <path d="m12.5 15.4 2.4 2.3 4.6-4.6" fill="none" stroke="#2dd4bf" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function Logo({ tone = 'default', compact = false }) {
  const title = tone === 'sidebar' ? 'text-sidebar-fg' : 'text-fg';
  const sub = tone === 'sidebar' ? 'text-sidebar-muted' : 'text-fg-subtle';
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark className="size-8 shrink-0" />
      {!compact && (
        <span className="leading-none">
          <span className={`block text-[0.9375rem] font-semibold tracking-tight ${title}`}>Réclamations</span>
          <span className={`mt-1 block font-mono text-[0.625rem] uppercase tracking-[0.12em] ${sub}`}>Console de service</span>
        </span>
      )}
    </span>
  );
}
