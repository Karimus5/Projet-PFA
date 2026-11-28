import { Menu } from 'lucide-react';
import NotificationBell from '../notifications/NotificationBell';
import ThemeToggle from '../ThemeToggle';
import Breadcrumbs from './Breadcrumbs';
import UserMenu from './UserMenu';

/**
 * En-tête des pages connectées : bouton de menu (mobile), fil d'Ariane, cloche des notifications
 * (BF10, notification-service), thème, compte.
 */
export default function Topbar({ user, onLogout, onOpenMenu, menuOpen, menuId }) {
  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur sm:px-6">
      <button
        type="button"
        className="btn-ghost btn-icon -ml-1.5 lg:hidden"
        aria-label="Ouvrir le menu"
        aria-expanded={menuOpen}
        aria-controls={menuId}
        onClick={onOpenMenu}
      >
        <Menu aria-hidden="true" />
      </button>

      <div className="min-w-0 flex-1">
        <Breadcrumbs role={user.role} />
      </div>

      <div className="flex items-center gap-1">
        <NotificationBell />
        <ThemeToggle />
        <span aria-hidden="true" className="mx-1.5 hidden h-6 w-px bg-line sm:block" />
        <UserMenu user={user} onLogout={onLogout} />
      </div>
    </header>
  );
}
