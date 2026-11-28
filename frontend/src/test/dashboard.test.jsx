import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { tokenStorage } from '../auth/tokenStorage';
import { ADMIN, AGENT, CLIENT, FACTURATION, mockApi, renderApp } from './utils';

const TOTALS = { NEW: 4, CLASSIFIED: 2, ASSIGNED: 3, IN_PROGRESS: 5, RESOLVED: 1, CLOSED: 6, REJECTED: 0 };

const summary = (id, status, overrides = {}) => ({
  id, title: `Réclamation ${id}`, status, category: FACTURATION, service: FACTURATION, assignedAgent: null,
  autoClassified: false, createdAt: '2026-11-20T09:00:00Z', updatedAt: '2026-11-20T09:00:00Z', ...overrides,
});

const page = (content, totalElements = content.length) => ({ content, page: 0, size: 100, totalElements, totalPages: 1 });

/**
 * Fausse liste : avec size=1, renvoie le total du statut demandé (comptes) ; toConfirm=true → 7 ;
 * sinon `lists[status ?? 'ALL']`.
 */
function claimsHandler(lists = {}, totals = TOTALS) {
  return (_init, url) => {
    const status = url.searchParams.get('status');
    if (url.searchParams.get('toConfirm') === 'true') return { status: 200, body: page([], 7) };
    if (url.searchParams.get('size') === '1') return { status: 200, body: page([], totals[status] ?? 0) };
    return { status: 200, body: lists[status ?? 'ALL'] ?? page([]) };
  };
}

const tile = (testId) => screen.findByTestId(testId);

describe('Tableau de bord', () => {
  it('client : comptes par statut, réclamations à valider et dernière activité', async () => {
    tokenStorage.set('jeton');
    const fetchMock = mockApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims': claimsHandler({
        ALL: page([
          summary(10, 'NEW', { updatedAt: '2026-11-20T09:00:00Z' }),
          summary(11, 'RESOLVED', { title: 'Colis abîmé', updatedAt: '2026-11-25T09:00:00Z' }),
        ]),
      }),
    });
    renderApp('/');

    expect(await screen.findByRole('heading', { name: 'Bonjour, Camille' })).toBeInTheDocument();
    expect(await tile('tuile-a-valider')).toHaveTextContent('1');
    const bars = await screen.findByRole('list', { name: 'Réclamations par statut' });
    expect(within(bars).getByRole('link', { name: /^Clôturée\s*6\s*\d+ %$/ })).toHaveAttribute('href', '/reclamations?statut=CLOSED');
    // Dernière activité : la plus récemment mise à jour d'abord.
    const activity = screen.getByRole('region', { name: 'Dernière activité' });
    const links = await within(activity).findAllByRole('link', { name: /R-00/ });
    expect(links[0]).toHaveTextContent('Colis abîmé');
    expect(screen.getAllByRole('link', { name: /Nouvelle réclamation/ })[0]).toHaveAttribute('href', '/reclamations/nouvelle');
    // Jamais de « à confirmer » ni de référentiel pour un client (le serveur répondrait 403).
    expect(fetchMock.mock.calls.some(([url]) => url.includes('toConfirm'))).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => url.includes('/admin/'))).toBe(false);
  });

  it('client sans réclamation : état vide avec une action proposée', async () => {
    tokenStorage.set('jeton');
    mockApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims': claimsHandler({}, {}),
    });
    renderApp('/');

    expect(await screen.findByText('Vous n’avez encore soumis aucune réclamation')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Soumettre une réclamation' })).toHaveAttribute('href', '/reclamations/nouvelle');
  });

  it('agent : à confirmer, à traiter et SES réclamations ouvertes (filtrées sur son id)', async () => {
    tokenStorage.set('jeton');
    const mine = { id: AGENT.id, name: AGENT.name };
    mockApi({
      'GET /api/auth/me': { status: 200, body: AGENT },
      'GET /api/claims': claimsHandler({
        ASSIGNED: page([summary(20, 'ASSIGNED', { assignedAgent: mine }), summary(21, 'ASSIGNED', { assignedAgent: { id: 99, name: 'Autre' } })]),
        IN_PROGRESS: page([summary(22, 'IN_PROGRESS', { assignedAgent: mine, title: 'Panne réseau' })]),
      }),
    });
    renderApp('/');

    expect(await tile('tuile-a-confirmer')).toHaveTextContent('7');
    expect(await tile('tuile-a-traiter')).toHaveTextContent('3');
    expect(await tile('tuile-mes-ouvertes')).toHaveTextContent('2');
    const own = screen.getByRole('region', { name: 'Mes réclamations ouvertes' });
    expect(await within(own).findByText('Panne réseau')).toBeInTheDocument();
    expect(within(own).queryByText('Réclamation 21')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /À confirmer/ })).toHaveAttribute('href', '/reclamations?aconfirmer=1');
  });

  it('agent : au-delà de 100 réclamations lues, le compte est signalé comme minimal', async () => {
    tokenStorage.set('jeton');
    mockApi({
      'GET /api/auth/me': { status: 200, body: AGENT },
      'GET /api/claims': claimsHandler({
        ASSIGNED: page([summary(30, 'ASSIGNED', { assignedAgent: { id: AGENT.id, name: AGENT.name } })], 250),
      }),
    });
    renderApp('/');

    expect(await tile('tuile-mes-ouvertes')).toHaveTextContent('≥ 1');
    expect(await screen.findByText(/Compte minimal/)).toBeInTheDocument();
  });

  it('admin : nouvelles à classer, répartition, indicateurs IA et nombre d’utilisateurs', async () => {
    tokenStorage.set('jeton');
    mockApi({
      'GET /api/auth/me': { status: 200, body: ADMIN },
      'GET /api/claims': claimsHandler(),
      'GET /api/auth/admin/users': { status: 200, body: [ADMIN, CLIENT, AGENT, { ...CLIENT, id: 9 }] },
      'GET /api/claims/admin/ai-stats': {
        status: 200,
        body: { predictions: 10, autoClassified: 8, confirmed: 3, corrected: 1, awaitingReview: 4, sentToManual: 2,
          lowConfidence: 1, unknownCategory: 0, unavailable: 1, autoClassificationRate: 0.8, correctionRate: 0.25 },
      },
    });
    renderApp('/');

    expect(await tile('tuile-nouvelles')).toHaveTextContent('4');
    expect(screen.getByRole('link', { name: /Nouvelles à classer/ })).toHaveAttribute('href', '/reclamations?statut=NEW');
    expect(await tile('tuile-utilisateurs')).toHaveTextContent('4');
    expect(screen.getByText('2 clients · 1 agents · 1 admins')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /Classées automatiquement 8 \(80 %\), Classement manuel 2 \(20 %\)/ })).toBeInTheDocument();
    expect(screen.getByText('Taux auto.').nextElementSibling).toHaveTextContent('80 %');
    const bars = screen.getByRole('list', { name: 'Réclamations par statut' });
    expect(within(bars).getAllByRole('listitem')).toHaveLength(7);
  });

  it('un bloc en erreur affiche « Réessayer » sans bloquer les autres', async () => {
    tokenStorage.set('jeton');
    let aiCalls = 0;
    mockApi({
      'GET /api/auth/me': { status: 200, body: ADMIN },
      'GET /api/claims': claimsHandler(),
      'GET /api/auth/admin/users': { status: 200, body: [ADMIN] },
      'GET /api/claims/admin/ai-stats': () => {
        aiCalls += 1;
        return aiCalls === 1
          ? { status: 500, body: { status: 500, message: 'Erreur interne' } }
          : { status: 200, body: { predictions: 0 } };
      },
    });
    const user = userEvent.setup();
    renderApp('/');

    const panel = await screen.findByRole('region', { name: 'Classement automatique' });
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Erreur interne');
    expect(await tile('tuile-nouvelles')).toHaveTextContent('4');

    await user.click(within(panel).getByRole('button', { name: 'Réessayer' }));
    expect(await within(panel).findByText('Aucune prédiction pour l’instant')).toBeInTheDocument();
  });
});
