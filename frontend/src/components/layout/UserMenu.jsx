import { ChevronDown, LogOut, UserRound } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ROLE_LABELS } from '../../config';
import Avatar from '../ui/Avatar';

/**
 * Menu du compte dans l'en-tête : nom, rôle, lien vers le profil, déconnexion.
 * Bouton à divulgation (aria-expanded) ; Échap ou clic à l'extérieur referment le menu.
 */
export default function UserMenu({ user, onLogout }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    function onPointerDown(event) {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const role = ROLE_LABELS[user.role] ?? user.role;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-2.5 rounded-md py-1 pl-1 pr-2 transition-colors hover:bg-surface-2"
      >
        <Avatar name={user.name} tone="SELF" />
        {/* Nom accessible = texte visible (+ précision) : critère « libellé dans le nom » (WCAG 2.5.3). */}
        <span className="sr-only md:hidden">{user.name}</span>
        <span className="hidden text-left leading-tight md:block">
          <span className="block max-w-40 truncate text-sm font-medium text-fg">{user.name}</span>
          <span className="block font-mono text-[0.6875rem] uppercase tracking-wider text-fg-subtle">{role}</span>
        </span>
        <span className="sr-only">, menu du compte</span>
        <ChevronDown aria-hidden="true" className={`hidden size-4 text-fg-subtle transition-transform md:block ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          id={menuId}
          className="absolute right-0 z-40 mt-2 w-64 animate-pop-in overflow-hidden rounded-lg border border-line bg-surface shadow-overlay"
        >
          <div className="border-b border-line px-4 py-3">
            <p className="truncate text-sm font-medium text-fg">{user.name}</p>
            <p className="truncate text-xs text-fg-muted">{user.email}</p>
            <p className="eyebrow mt-1.5">{role}</p>
          </div>
          <ul className="p-1.5">
            <li>
              <Link
                to="/profil"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-fg hover:bg-surface-2"
              >
                <UserRound aria-hidden="true" className="size-4 text-fg-muted" />
                Mon profil
              </Link>
            </li>
            <li>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onLogout();
                }}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm text-danger hover:bg-danger-soft"
              >
                <LogOut aria-hidden="true" className="size-4" />
                Déconnexion
              </button>
            </li>
          </ul>
        </div>
      )}
    </div>
  );
}
