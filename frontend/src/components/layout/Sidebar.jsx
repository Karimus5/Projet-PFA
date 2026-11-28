import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { NavLink, useLocation } from 'react-router';
import { navSectionsFor } from '../../navigation';
import Logo from './Logo';

function NavItem({ item, collapsed, onNavigate }) {
  const { pathname } = useLocation();
  const Icon = item.icon;
  const base = `group relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors
    ${collapsed ? 'justify-center px-0' : ''}`;

  if (!item.available) {
    return (
      <span
        aria-disabled="true"
        title={`${item.label} — fonctionnalité à venir`}
        className={`${base} cursor-not-allowed text-sidebar-muted/70`}
      >
        <Icon aria-hidden="true" className="size-[1.125rem] shrink-0" />
        <span className={collapsed ? 'sr-only' : 'flex-1 truncate'}>{item.label}</span>
        {!collapsed && (
          <span className="rounded border border-sidebar-line px-1.5 py-px font-mono text-[0.625rem] uppercase tracking-wider text-sidebar-muted">
            Bientôt
          </span>
        )}
      </span>
    );
  }

  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) => {
        const active = isActive && !(item.exclude && pathname.startsWith(item.exclude));
        return `${base} focus-visible:outline-sidebar-active ${
          active ? 'bg-sidebar-hover text-sidebar-fg' : 'text-sidebar-muted hover:bg-sidebar-hover hover:text-sidebar-fg'
        }`;
      }}
    >
      {({ isActive }) => {
        const active = isActive && !(item.exclude && pathname.startsWith(item.exclude));
        return (
          <>
            {/* Repère d'entrée active : filet sarcelle à gauche */}
            <span
              aria-hidden="true"
              className={`absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-sidebar-active transition-opacity ${active ? 'opacity-100' : 'opacity-0'}`}
            />
            <Icon aria-hidden="true" className={`size-[1.125rem] shrink-0 ${active ? 'text-sidebar-active' : ''}`} />
            <span className={collapsed ? 'sr-only' : 'truncate'}>{item.label}</span>
          </>
        );
      }}
    </NavLink>
  );
}

/**
 * Menu latéral (toujours sombre), adapté au rôle. `collapsed` : icônes seules (bureau) ; les libellés
 * restent lus par les lecteurs d'écran (sr-only) et affichés en infobulle.
 */
export default function Sidebar({ role, collapsed = false, onToggleCollapsed, onNavigate, id }) {
  const sections = navSectionsFor(role);
  return (
    <div id={id} className="flex h-full flex-col bg-sidebar text-sidebar-fg">
      <div className={`flex h-16 shrink-0 items-center border-b border-sidebar-line ${collapsed ? 'justify-center px-2' : 'px-5'}`}>
        <Logo tone="sidebar" compact={collapsed} />
      </div>

      <nav aria-label="Navigation principale" className="flex-1 overflow-y-auto px-3 py-4">
        {sections.map((section) => (
          <div key={section.id} className="mb-5 last:mb-0">
            {collapsed ? (
              <div aria-hidden="true" className="mx-auto mb-2 h-px w-6 bg-sidebar-line first:hidden" />
            ) : (
              <p className="mb-1.5 px-3 font-mono text-[0.625rem] font-medium uppercase tracking-[0.14em] text-sidebar-muted">
                {section.label}
              </p>
            )}
            <ul className="space-y-0.5">
              {section.items.map((item) => (
                <li key={item.label}>
                  <NavItem item={item} collapsed={collapsed} onNavigate={onNavigate} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      {onToggleCollapsed && (
        <div className="border-t border-sidebar-line p-3">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Déplier le menu' : 'Replier le menu'}
            title={collapsed ? 'Déplier le menu' : 'Replier le menu'}
            className={`flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm text-sidebar-muted transition-colors
              hover:bg-sidebar-hover hover:text-sidebar-fg focus-visible:outline-sidebar-active ${collapsed ? 'justify-center px-0' : ''}`}
          >
            {collapsed ? <PanelLeftOpen aria-hidden="true" className="size-[1.125rem]" /> : <PanelLeftClose aria-hidden="true" className="size-[1.125rem]" />}
            {!collapsed && <span>Replier le menu</span>}
          </button>
        </div>
      )}
    </div>
  );
}
