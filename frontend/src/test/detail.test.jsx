import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { tokenStorage } from '../auth/tokenStorage';
import { ageOf, lifecycleOf } from '../claims/lifecycle';
import { formatDuration } from '../utils/format';
import { CLIENT, assignedClaim, claimDetail, mockApi, renderApp } from './utils';

const entry = (oldStatus, newStatus, changedAt, authorRole = 'ADMIN', authorId = 1) =>
  ({ oldStatus, newStatus, authorId, authorRole, note: null, changedAt });

describe('Cycle de vie (logique)', () => {
  it('étapes franchies, étape actuelle et dates lues dans l’historique', () => {
    const claim = assignedClaim('IN_PROGRESS', {
      history: [
        entry(null, 'NEW', '2026-11-10T09:00:00Z', 'CLIENT', 2),
        entry('NEW', 'CLASSIFIED', '2026-11-10T09:00:01Z', 'SYSTEM', 0),
        entry('CLASSIFIED', 'ASSIGNED', '2026-11-11T10:00:00Z'),
        entry('ASSIGNED', 'IN_PROGRESS', '2026-11-12T10:00:00Z', 'AGENT', 3),
      ],
    });
    const { steps, rejected } = lifecycleOf(claim);
    expect(rejected).toBe(false);
    expect(steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'current', 'upcoming', 'upcoming']);
    expect(steps[2].reachedAt).toBe('2026-11-11T10:00:00Z');
    expect(steps[4].reachedAt).toBeNull();
  });

  it('réouverture : « Résolue » repasse à venir ; clôture : toutes les étapes franchies', () => {
    expect(lifecycleOf(assignedClaim('IN_PROGRESS')).steps[4].state).toBe('upcoming');
    expect(lifecycleOf(assignedClaim('CLOSED')).steps.every((s) => s.state === 'done')).toBe(true);
  });

  it('rejet traité à part : seule « Nouvelle » est franchie', () => {
    const claim = claimDetail({ status: 'REJECTED', history: [
      entry(null, 'NEW', '2026-11-10T09:00:00Z', 'CLIENT', 2), entry('NEW', 'REJECTED', '2026-11-12T09:00:00Z')] });
    const result = lifecycleOf(claim);
    expect(result.rejected).toBe(true);
    expect(result.rejectedAt).toBe('2026-11-12T09:00:00Z');
    expect(result.steps.map((s) => s.state)).toEqual(['done', 'upcoming', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
  });

  it('ancienneté : ouverte depuis la création, ou durée jusqu’à la clôture', () => {
    const now = new Date('2026-11-13T09:00:00Z');
    const open = ageOf(claimDetail(), now);
    expect(open.label).toBe('Ouverte depuis');
    expect(formatDuration(open.from, open.to)).toBe('3 jours');

    const closed = ageOf(assignedClaim('CLOSED', { history: [entry('RESOLVED', 'CLOSED', '2026-11-15T09:00:00Z', 'CLIENT', 2)] }), now);
    expect(closed.label).toBe('Clôturée après');
    expect(formatDuration(closed.from, closed.to)).toBe('5 jours');
    expect(formatDuration('2026-11-13T08:30:00Z', now)).toBe('moins d’une heure');
  });
});

describe('Page de détail', () => {
  it('affiche la barre de progression avec l’étape actuelle et l’ancienneté', async () => {
    tokenStorage.set('jeton');
    mockApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': { status: 200, body: assignedClaim('ASSIGNED') },
    });
    renderApp('/reclamations/42');

    const steps = await screen.findByRole('list', { name: 'Cycle de vie de la réclamation' });
    const current = within(steps).getAllByRole('listitem').find((li) => li.getAttribute('aria-current') === 'step');
    expect(current).toHaveTextContent('Affectée');
    expect(current).toHaveTextContent('étape actuelle');
    expect(screen.getByText('Ouverte depuis')).toBeInTheDocument();
    expect(screen.getAllByText('R-0042')).toHaveLength(2); // en-tête de page + fil d'Ariane
  });

  it('une réclamation rejetée affiche le rejet à part', async () => {
    tokenStorage.set('jeton');
    mockApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': { status: 200, body: claimDetail({ status: 'REJECTED' }) },
    });
    renderApp('/reclamations/42');

    expect(await screen.findByRole('note')).toHaveTextContent('Réclamation rejetée');
    expect(screen.getByText('Rejetée après')).toBeInTheDocument();
  });

  it('les retours d’action sont des toasts (succès puis fermeture)', async () => {
    tokenStorage.set('jeton');
    const resolved = assignedClaim('RESOLVED');
    mockApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': { status: 200, body: resolved },
      'PATCH /api/claims/42/status': { status: 200, body: assignedClaim('CLOSED') },
    });
    const user = userEvent.setup();
    renderApp('/reclamations/42');

    await user.click(await screen.findByRole('button', { name: 'Clôturer' }));
    const messages = screen.getByRole('region', { name: 'Messages' });
    expect(await within(messages).findByRole('status')).toHaveTextContent('Statut passé à « Clôturée ».');
    await user.click(within(messages).getByRole('button', { name: 'Fermer la notification' }));
    expect(within(messages).queryByRole('status')).not.toBeInTheDocument();
  });

  it('erreur de chargement : message et « Réessayer »', async () => {
    tokenStorage.set('jeton');
    let calls = 0;
    mockApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': () => {
        calls += 1;
        return calls === 1 ? { status: 500, body: { status: 500, message: 'Erreur interne' } } : { status: 200, body: claimDetail() };
      },
    });
    const user = userEvent.setup();
    renderApp('/reclamations/42');

    expect(await screen.findByRole('alert')).toHaveTextContent('Erreur interne');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByRole('heading', { name: 'Facture erronée' })).toBeInTheDocument();
  });
});
