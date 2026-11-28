import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { tokenStorage } from '../auth/tokenStorage';
import { breadcrumbsFor, claimRef, navItemsFor } from '../navigation';
import { ADMIN, AGENT, CLIENT, mockApi, renderApp } from './utils';

const linkNames = (nav) => within(nav).getAllByRole('link').map((link) => link.textContent);

describe('Menu latéral selon le rôle', () => {
  afterEach(() => window.localStorage.clear());

  it.each([
    ['CLIENT', CLIENT, ['Tableau de bord', 'Mes réclamations', 'Nouvelle réclamation', 'Mon profil']],
    ['AGENT', AGENT, ['Tableau de bord', 'Réclamations du service', 'Mon profil']],
    ['ADMIN', ADMIN, ['Tableau de bord', 'Réclamations', 'Référentiels', 'Utilisateurs', 'Intelligence artificielle', 'Mon profil']],
  ])('%s : seules ses entrées sont des liens', async (_role, account) => {
    tokenStorage.set('jeton');
    mockApi({ 'GET /api/auth/me': { status: 200, body: account } });
    renderApp('/profil');

    await screen.findByRole('heading', { name: 'Mon profil' });
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    const expected = navItemsFor(account.role).filter((item) => item.available).map((item) => item.label);
    expect(linkNames(nav)).toEqual(expected);
  });

  it('les entrées Notifications et Statistiques sont réservées, sans lien', async () => {
    tokenStorage.set('jeton');
    mockApi({ 'GET /api/auth/me': { status: 200, body: ADMIN } });
    renderApp('/profil');

    await screen.findByRole('heading', { name: 'Mon profil' });
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    for (const label of ['Notifications', 'Statistiques']) {
      expect(within(nav).queryByRole('link', { name: label })).not.toBeInTheDocument();
      expect(within(nav).getByText(label).closest('[aria-disabled="true"]')).not.toBeNull();
    }
    // Emplacement des notifications dans l'en-tête, désactivé.
    expect(screen.getByRole('button', { name: 'Notifications (bientôt disponible)' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('le menu se replie (libellés conservés pour les lecteurs d’écran) et le choix est mémorisé', async () => {
    tokenStorage.set('jeton');
    mockApi({ 'GET /api/auth/me': { status: 200, body: CLIENT } });
    const user = userEvent.setup();
    renderApp('/profil');

    await screen.findByRole('heading', { name: 'Mon profil' });
    await user.click(screen.getByRole('button', { name: 'Replier le menu' }));

    expect(screen.getByRole('button', { name: 'Déplier le menu' })).toHaveAttribute('aria-expanded', 'false');
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).getByRole('link', { name: 'Mes réclamations' })).toBeInTheDocument();
    expect(window.localStorage.getItem('sidebar')).toBe('collapsed');
  });

  it('menu mobile : s’ouvre en dialogue, garde le focus et se ferme avec Échap', async () => {
    tokenStorage.set('jeton');
    mockApi({ 'GET /api/auth/me': { status: 200, body: CLIENT } });
    const user = userEvent.setup();
    renderApp('/profil');

    await screen.findByRole('heading', { name: 'Mon profil' });
    const opener = screen.getByRole('button', { name: 'Ouvrir le menu' });
    await user.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Menu' });
    expect(dialog).toContainElement(document.activeElement);
    // Tab depuis le dernier élément revient au premier (piège de focus).
    within(dialog).getByRole('button', { name: 'Fermer le menu' }).focus();
    await user.tab();
    expect(dialog).toContainElement(document.activeElement);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});

describe("Fil d'Ariane", () => {
  it('se déduit du chemin et du rôle', () => {
    expect(breadcrumbsFor('/', 'CLIENT')).toEqual([]);
    expect(breadcrumbsFor('/reclamations/42', 'AGENT')).toEqual([
      { label: 'Accueil', to: '/' },
      { label: 'Réclamations du service', to: '/reclamations' },
      { label: 'R-0042' },
    ]);
    expect(breadcrumbsFor('/admin/ia', 'ADMIN').map((c) => c.label)).toEqual(['Accueil', 'Administration', 'Intelligence artificielle']);
    expect(claimRef(7)).toBe('R-0007');
  });

  it("s'affiche dans l'en-tête avec la page courante", async () => {
    tokenStorage.set('jeton');
    mockApi({ 'GET /api/auth/me': { status: 200, body: CLIENT } });
    renderApp('/profil');

    const trail = await screen.findByRole('navigation', { name: "Fil d'Ariane" });
    expect(within(trail).getByRole('link', { name: 'Accueil' })).toHaveAttribute('href', '/');
    expect(within(trail).getByText('Mon profil')).toHaveAttribute('aria-current', 'page');
  });
});
