import { ChevronRight } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { breadcrumbsFor } from '../../navigation';

/** Fil d'Ariane de l'en-tête, déduit du chemin (navigation.js). */
export default function Breadcrumbs({ role }) {
  const { pathname } = useLocation();
  const crumbs = breadcrumbsFor(pathname, role);
  if (crumbs.length === 0) {
    return <p className="truncate text-sm font-medium text-fg">Tableau de bord</p>;
  }
  return (
    <nav aria-label="Fil d'Ariane" className="min-w-0">
      <ol className="flex min-w-0 items-center gap-1 text-sm">
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${crumb.label}-${index}`} className={`flex min-w-0 items-center gap-1 ${last ? '' : 'hidden sm:flex'}`}>
              {crumb.to ? (
                <Link to={crumb.to} className="truncate text-fg-muted hover:text-fg hover:underline underline-offset-2">
                  {crumb.label}
                </Link>
              ) : (
                <span aria-current={last ? 'page' : undefined} className={`truncate ${last ? 'font-medium text-fg' : 'text-fg-muted'}`}>
                  {crumb.label}
                </span>
              )}
              {!last && <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-fg-subtle" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
