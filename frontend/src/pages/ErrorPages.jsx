import { ArrowLeft, Compass, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router';

function ErrorPage({ code, title, icon: Icon, children }) {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center py-16 text-center">
      <span className="flex size-14 items-center justify-center rounded-full border border-line bg-surface text-accent shadow-card">
        <Icon aria-hidden="true" className="size-6" />
      </span>
      <p className="mt-6 font-mono text-sm font-medium tracking-[0.2em] text-fg-subtle">ERREUR {code}</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-fg">{title}</h1>
      <p className="mt-2 text-fg-muted">{children}</p>
      <Link to="/" className="btn-primary mt-8">
        <ArrowLeft aria-hidden="true" />
        Retour à l'accueil
      </Link>
    </div>
  );
}

export function ForbiddenPage() {
  return (
    <ErrorPage code="403" title="Accès refusé" icon={ShieldAlert}>
      Vous n'avez pas les droits nécessaires pour accéder à cette page.
    </ErrorPage>
  );
}

export function NotFoundPage() {
  return (
    <ErrorPage code="404" title="Page introuvable" icon={Compass}>
      La page demandée n'existe pas ou a été déplacée.
    </ErrorPage>
  );
}
