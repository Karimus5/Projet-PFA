import { Suspense } from 'react';
import { Link, Outlet } from 'react-router';
import ThemeToggle from '../ThemeToggle';
import { PageSkeleton } from '../ui/Skeleton';
import Logo from './Logo';

/**
 * Mise en page des pages publiques de connexion et d'inscription : formulaire centré dans
 * l'espace disponible ; sur grand écran, panneau d'accompagnement sombre à gauche.
 */
export default function AuthLayout() {
  return (
    <div className="flex min-h-screen bg-canvas text-fg">
      <aside className="relative hidden w-[44%] max-w-2xl flex-col justify-between overflow-hidden bg-sidebar p-10 lg:flex xl:p-14">
        {/* Halo sarcelle discret, purement décoratif */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-40 -right-40 size-[36rem] rounded-full bg-teal-500/20 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-br from-transparent via-transparent to-teal-900/30"
        />
        <div className="relative"><Logo tone="sidebar" /></div>
        <div className="relative max-w-md">
          <h2 className="text-4xl font-semibold leading-tight tracking-tight text-sidebar-fg xl:text-5xl">
            Vos réclamations, suivies de bout en bout.
          </h2>
          <p className="mt-5 text-base leading-relaxed text-sidebar-muted">
            Déposez, suivez et traitez chaque demande au même endroit, avec un classement automatique
            validé par nos agents.
          </p>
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
