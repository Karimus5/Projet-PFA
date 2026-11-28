import { X } from 'lucide-react';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router';
import { useAuth } from '../auth/AuthContext';
import { NotificationsProvider } from '../notifications/NotificationsContext';
import Logo from './layout/Logo';
import Sidebar from './layout/Sidebar';
import Topbar from './layout/Topbar';
import ThemeToggle from './ThemeToggle';
import { PageSkeleton } from './ui/Skeleton';
import { useFocusTrap } from './ui/useFocusTrap';

const COLLAPSE_KEY = 'sidebar';
const MOBILE_MENU_ID = 'menu-mobile';

function readCollapsed() {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

function SkipLink() {
  return (
    <a
      href="#contenu"
      className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-md focus:bg-accent focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-accent-fg"
    >
      Aller au contenu
    </a>
  );
}

/** Contenu de la page courante ; les pages sont chargées à la demande (AppRoutes.jsx). */
function PageOutlet() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Outlet />
    </Suspense>
  );
}

/** Menu mobile : panneau latéral modal (piège de focus, Échap, voile cliquable). */
function MobileMenu({ role, onClose }) {
  const panelRef = useRef(null);
  useFocusTrap(panelRef, true, { onEscape: onClose });
  return (
    <div className="fixed inset-0 z-40 lg:hidden">
      <div aria-hidden="true" className="absolute inset-0 animate-fade-in bg-zinc-950/60" onClick={onClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        tabIndex={-1}
        className="absolute inset-y-0 left-0 w-72 max-w-[85vw] animate-fade-in shadow-overlay"
      >
        <Sidebar role={role} onNavigate={onClose} id={MOBILE_MENU_ID} />
        <button
          type="button"
          onClick={onClose}
          aria-label="Fermer le menu"
          className="absolute right-3 top-4 rounded-md p-1.5 text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-fg focus-visible:outline-sidebar-active"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </div>
    </div>
  );
}

/**
 * Mise en page de l'application.
 * - Connecté : menu latéral adapté au rôle (repliable sur bureau, tiroir sur mobile) + en-tête
 *   (fil d'Ariane, notifications, thème, compte).
 * - Non connecté (pages d'erreur) : simple barre avec le logo.
 * Les pages de connexion et d'inscription ont leur propre mise en page (AuthLayout).
 */
export default function Layout() {
  const { user, loading, logout } = useAuth();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { pathname } = useLocation();

  // Changement de page : le menu mobile se referme.
  useEffect(() => setMobileOpen(false), [pathname]);

  function toggleCollapsed() {
    setCollapsed((value) => {
      try {
        window.localStorage.setItem(COLLAPSE_KEY, value ? 'expanded' : 'collapsed');
      } catch {
        // préférence non mémorisée (stockage indisponible)
      }
      return !value;
    });
  }

  if (!user) {
    return (
      <div className="flex min-h-screen flex-col bg-canvas text-fg">
        <SkipLink />
        <header className="flex h-16 items-center justify-between border-b border-line bg-surface px-4 sm:px-6">
          <Link to="/"><Logo /></Link>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {!loading && (
              <>
                <Link to="/connexion" className="btn-secondary">Connexion</Link>
                <Link to="/inscription" className="btn-primary hidden sm:inline-flex">Inscription</Link>
              </>
            )}
          </div>
        </header>
        <main id="contenu" tabIndex={-1} className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-8 outline-none sm:px-6 *:w-full">
          <PageOutlet />
        </main>
      </div>
    );
  }

  // Notifications (compteur rafraîchi périodiquement) : seulement une fois connecté.
  return (
    <NotificationsProvider>
    <div className="min-h-screen bg-canvas text-fg">
      <SkipLink />
      {/* Bureau : menu fixe, repliable */}
      <aside
        className={`fixed inset-y-0 left-0 z-30 hidden border-r border-sidebar-line transition-[width] duration-200 lg:block ${
          collapsed ? 'w-sidebar-collapsed' : 'w-sidebar'
        }`}
      >
        <Sidebar role={user.role} collapsed={collapsed} onToggleCollapsed={toggleCollapsed} />
      </aside>

      {mobileOpen && <MobileMenu role={user.role} onClose={() => setMobileOpen(false)} />}

      <div className={`flex min-h-screen flex-col transition-[padding] duration-200 ${collapsed ? 'lg:pl-sidebar-collapsed' : 'lg:pl-sidebar'}`}>
        <Topbar
          user={user}
          onLogout={() => logout()}
          onOpenMenu={() => setMobileOpen(true)}
          menuOpen={mobileOpen}
          menuId={MOBILE_MENU_ID}
        />
        <main id="contenu" tabIndex={-1} className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 outline-none sm:px-6 lg:px-8 lg:py-8 *:w-full">
          <PageOutlet />
        </main>
        <footer className="border-t border-line px-4 py-4 text-center font-mono text-[0.6875rem] uppercase tracking-wider text-fg-subtle sm:px-6">
          Plateforme de gestion des réclamations · PFA EMSI 2026-2027
        </footer>
      </div>
    </div>
    </NotificationsProvider>
  );
}
