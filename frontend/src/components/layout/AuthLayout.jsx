import { Check, ShieldCheck, Sparkles, Workflow } from 'lucide-react';
import { Suspense } from 'react';
import { Link, Outlet } from 'react-router';
import ThemeToggle from '../ThemeToggle';
import { PageSkeleton } from '../ui/Skeleton';
import Logo from './Logo';

const STEPS = ['Nouvelle', 'Classée', 'Affectée', 'En cours', 'Résolue', 'Clôturée'];

const POINTS = [
  { icon: Sparkles, title: 'Classement automatique', text: 'Catégorie et service proposés par le modèle, validés par un agent.' },
  { icon: Workflow, title: 'Suivi de bout en bout', text: 'Chaque changement de statut est historisé et visible.' },
  { icon: ShieldCheck, title: 'Accès par rôle', text: 'Client, agent, administrateur : chacun voit ce qui le concerne.' },
];

/** Visuel décoratif : cycle de vie d'une réclamation, étape « En cours » mise en avant. */
function LifecycleIllustration() {
  const current = 3;
  return (
    <div aria-hidden="true" className="rounded-lg border border-sidebar-line bg-white/[0.03] p-5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-xs text-sidebar-muted">R-0042</span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/15 px-2 py-0.5 text-xs font-medium text-amber-200">
          <span className="size-1.5 rounded-full bg-amber-300" /> En cours
        </span>
      </div>
      <p className="mt-2 text-sm font-medium text-sidebar-fg">Facture de novembre erronée</p>
      <ol className="mt-5 flex items-center">
        {STEPS.map((step, index) => (
          <li key={step} className="flex flex-1 items-center last:flex-none">
            <span
              className={`flex size-6 items-center justify-center rounded-full font-mono text-[0.625rem] ${
                index < current ? 'bg-sidebar-active text-zinc-950'
                  : index === current ? 'border-2 border-sidebar-active text-sidebar-active' : 'border border-sidebar-line text-sidebar-muted'
              }`}
            >
              {index < current ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}
            </span>
            {index < STEPS.length - 1 && (
              <span className={`mx-1 h-px flex-1 ${index < current ? 'bg-sidebar-active' : 'bg-sidebar-line'}`} />
            )}
          </li>
        ))}
      </ol>
      <div className="mt-2 flex justify-between font-mono text-[0.5625rem] uppercase tracking-wider text-sidebar-muted">
        <span>Nouvelle</span><span>Clôturée</span>
      </div>
      <div className="mt-5 flex items-center gap-3 rounded-md border border-sidebar-line bg-black/20 px-3 py-2.5">
        <Sparkles className="size-4 shrink-0 text-sidebar-active" />
        <span className="text-xs text-sidebar-muted">Classée automatiquement · <span className="text-sidebar-fg">Facturation</span></span>
      </div>
    </div>
  );
}

/**
 * Mise en page des pages publiques de connexion et d'inscription : formulaire centré dans
 * l'espace disponible ; sur grand écran, panneau d'accompagnement sombre à gauche.
 */
export default function AuthLayout() {
  return (
    <div className="flex min-h-screen bg-canvas text-fg">
      <aside className="relative hidden w-[44%] max-w-2xl flex-col justify-between overflow-hidden bg-sidebar p-10 lg:flex xl:p-14">
        {/* Trame discrète en fond */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.07] [background-image:linear-gradient(to_right,#fff_1px,transparent_1px),linear-gradient(to_bottom,#fff_1px,transparent_1px)] [background-size:32px_32px]"
        />
        <div className="relative"><Logo tone="sidebar" /></div>
        <div className="relative max-w-md">
          <p className="font-mono text-xs uppercase tracking-[0.14em] text-sidebar-active">Plateforme intelligente</p>
          <h2 className="mt-3 text-3xl font-semibold leading-tight tracking-tight text-sidebar-fg">
            Chaque réclamation, du dépôt à la clôture.
          </h2>
          <div className="mt-8"><LifecycleIllustration /></div>
          <ul className="mt-8 space-y-4">
            {POINTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md border border-sidebar-line text-sidebar-active">
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                <span>
                  <span className="block text-sm font-medium text-sidebar-fg">{title}</span>
                  <span className="block text-sm text-sidebar-muted">{text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative font-mono text-[0.6875rem] uppercase tracking-wider text-sidebar-muted">PFA EMSI · 2026-2027</p>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 items-center justify-between px-4 sm:px-8">
          <Link to="/" className="lg:invisible"><Logo /></Link>
          <ThemeToggle />
        </header>
        {/* m-auto : centré verticalement s'il y a la place, défilement normal sinon (jamais coupé). */}
        <main id="contenu" className="flex flex-1 flex-col px-4 pb-10 sm:px-8">
          <div className="m-auto w-full max-w-sm py-6">
            <Suspense fallback={<PageSkeleton />}>
              <Outlet />
            </Suspense>
          </div>
        </main>
      </div>
    </div>
  );
}
