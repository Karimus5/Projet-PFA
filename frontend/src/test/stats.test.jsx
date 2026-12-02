import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { tokenStorage } from '../auth/tokenStorage';
import { formatHours } from '../pages/AdminStatsPage';
import { parseCsv, toExcelCsv } from '../stats/excelCsv';
import { addDays, granularityFor, isoDay, pointsFor, readPeriod, validateCustom } from '../stats/period';
import { ADMIN, AGENT, CLIENT, mockApi, renderApp } from './utils';

const me = (user) => ({ 'GET /api/auth/me': { status: 200, body: user } });
const PATH = '/admin/statistiques?periode=perso&du=2026-11-01&au=2026-11-03';

const OVERVIEW = {
  from: '2026-11-01', to: '2026-11-03', total: 6, open: 3, resolved: 1, closed: 1, rejected: 1,
  averageTakeChargeHours: null, takeChargeSample: 0, averageResolutionHours: 26.5, resolutionSample: 2,
  resolutionRate: 0.3333,
};
const BREAKDOWN = {
  from: '2026-11-01', to: '2026-11-03',
  byStatus: [
    { status: 'NEW', count: 1 }, { status: 'CLASSIFIED', count: 1 }, { status: 'ASSIGNED', count: 1 },
    { status: 'IN_PROGRESS', count: 0 }, { status: 'RESOLVED', count: 1 }, { status: 'CLOSED', count: 1 },
    { status: 'REJECTED', count: 1 },
  ],
  byCategory: [{ id: 1, name: 'Facturation', count: 4 }, { id: null, name: 'Non classée', count: 2 }],
  byService: [{ id: 3, name: 'Livraison', count: 4 }, { id: null, name: 'Non attribué', count: 2 }],
};
const TIMELINE = {
  from: '2026-11-01', to: '2026-11-03', granularity: 'day',
  points: [
    { start: '2026-11-01', created: 3, resolved: 0 },
    { start: '2026-11-02', created: 2, resolved: 1 },
    { start: '2026-11-03', created: 1, resolved: 1 },
  ],
};
const AGENTS = {
  from: '2026-11-01', to: '2026-11-03',
  agents: [
    { agentId: 12, agentName: 'Nadia Agent', assigned: 3,
      byStatus: { NEW: 0, CLASSIFIED: 0, ASSIGNED: 1, IN_PROGRESS: 0, RESOLVED: 1, CLOSED: 1, REJECTED: 0 },
      openNow: 4, averageResolutionHours: 26.5, resolutionSample: 2 },
    { agentId: 15, agentName: null, assigned: 0,
      byStatus: { NEW: 0, CLASSIFIED: 0, ASSIGNED: 0, IN_PROGRESS: 0, RESOLVED: 0, CLOSED: 0, REJECTED: 0 },
      openNow: 2, averageResolutionHours: null, resolutionSample: 0 },
    // Même nom que l'agent 12, distingué par son numéro ; aucune ouverte (masqué du graphique).
    { agentId: 31, agentName: 'Nadia Agent', assigned: 2,
      byStatus: { NEW: 0, CLASSIFIED: 0, ASSIGNED: 0, IN_PROGRESS: 0, RESOLVED: 0, CLOSED: 2, REJECTED: 0 },
      openNow: 0, averageResolutionHours: 10, resolutionSample: 2 },
    // Inactif : rien sur la période, rien d'ouvert (masqué par défaut).
    { agentId: 40, agentName: 'Ines Inactive', assigned: 0,
      byStatus: { NEW: 0, CLASSIFIED: 0, ASSIGNED: 0, IN_PROGRESS: 0, RESOLVED: 0, CLOSED: 0, REJECTED: 0 },
      openNow: 0, averageResolutionHours: null, resolutionSample: 0 },
  ],
};

function statsHandlers(overrides = {}) {
  return {
    ...me(ADMIN),
    'GET /api/stats/overview': { status: 200, body: OVERVIEW },
    'GET /api/stats/breakdown': { status: 200, body: BREAKDOWN },
    'GET /api/stats/timeline': { status: 200, body: TIMELINE },
    'GET /api/stats/agents': { status: 200, body: AGENTS },
    ...overrides,
  };
}

const callsTo = (fetchMock, method, path) =>
  fetchMock.mock.calls.filter(([url, init = {}]) => (init.method ?? 'GET') === method && new URL(url).pathname === path);
const lastQuery = (fetchMock, path) => {
  const calls = callsTo(fetchMock, 'GET', path);
  return calls.length ? new URL(calls[calls.length - 1][0]).searchParams : null;
};

describe('Règles de période (stats/period.js)', () => {
  it('préréglages calculés depuis aujourd’hui, 30 jours par défaut', () => {
    const p = readPeriod(new URLSearchParams(''), '2026-11-28');
    expect(p).toMatchObject({ preset: '30j', from: '2026-10-30', to: '2026-11-28', granularity: 'day' });
    expect(readPeriod(new URLSearchParams('periode=7j'), '2026-11-28')).toMatchObject({ from: '2026-11-22' });
    expect(readPeriod(new URLSearchParams('periode=90j'), '2026-03-31')).toMatchObject({ from: '2026-01-01' });
    expect(readPeriod(new URLSearchParams('periode=nimporte'), '2026-11-28').preset).toBe('30j');
  });

  it('période personnalisée validée comme le stats-service ; semaine au-delà de 92 jours', () => {
    expect(validateCustom('2026-11-03', '2026-11-01')).toHaveProperty('au');
    expect(validateCustom('', '2026-11-01')).toEqual({ du: 'Date obligatoire.' });
    expect(validateCustom('2026-02-30', '2026-03-01')).toHaveProperty('du');
    expect(validateCustom('1999-12-31', '2026-03-01')).toHaveProperty('du');
    expect(validateCustom('2000-01-01', '2026-03-01')).toHaveProperty('au'); // > 366 semaines
    expect(validateCustom('2026-01-01', '2026-11-28')).toEqual({});
    expect(granularityFor('2026-01-01', '2026-04-02')).toBe('day'); // 92 jours
    expect(granularityFor('2026-01-01', '2026-04-03')).toBe('week');
    expect(pointsFor('2026-11-25', '2026-12-31')).toBe(37);
    expect(pointsFor('2026-08-01', '2026-11-30')).toBe(19); // samedi 1er août → semaine du lundi 27 juillet ; 30 nov. = lundi
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('délais : une décimale en heures, « — » si non calculable (jamais 0)', () => {
    expect(formatHours(26.5)).toBe('26,5 h');
    expect(formatHours(3)).toBe('3,0 h');
    expect(formatHours(0)).toBe('0,0 h');
    expect(formatHours(null)).toBe('—');
  });

  it('CSV adapté à Excel : BOM, « ; », décimales à virgule, contenu et apostrophes conservés', () => {
    const source = '"section","element","indicateur","valeur"\r\n"vue_ensemble","","taux_resolution","0.6667"\r\n'
      + '"agent","Agent n° 12","affectees","3"\r\n"categorie","\'=SOMME(A1)","reclamations","2"\r\n"x","a ""b"", c","d","2026-11-01"\r\n';
    const excel = toExcelCsv(source);
    expect(excel.charCodeAt(0)).toBe(0xfeff);
    expect(excel).toContain('"vue_ensemble";"";"taux_resolution";"0,6667"\r\n');
    expect(excel).toContain('"agent";"Agent n° 12";"affectees";"3"');
    expect(excel).toContain('"categorie";"\'=SOMME(A1)"');
    expect(parseCsv(source)[4]).toEqual(['x', 'a "b", c', 'd', '2026-11-01']);
    expect(excel).toContain('"2026-11-01"');
  });
});

describe('Page Statistiques (/admin/statistiques)', () => {
  it('affiche les indicateurs, « — » pour un délai non calculable, la répartition, l’évolution et les agents', async () => {
    tokenStorage.set('jeton-admin');
    const fetchMock = mockApi(statsHandlers());
    renderApp(PATH);

    expect(await screen.findByTestId('stat-total')).toHaveTextContent('6');
    expect(screen.getByRole('heading', { level: 1, name: 'Statistiques' })).toBeInTheDocument();
    expect(screen.getByTestId('stat-open')).toHaveTextContent('3');
    expect(screen.getByTestId('stat-rate')).toHaveTextContent('33,3 %');
    expect(screen.getByTestId('stat-take-charge')).toHaveTextContent(/^—$/);
    expect(screen.getByText(/Aucune réclamation passée « En cours »/)).toBeInTheDocument();
    expect(screen.getByTestId('stat-resolution')).toHaveTextContent('26,5 h');
    expect(screen.getByText(/premier passage|dernière résolution \(réclamations résolues ou clôturées\)/)).toBeInTheDocument();
    expect(screen.getByText('(Résolues + clôturées) ÷ total des réclamations de la période.')).toBeInTheDocument();

    // Répartition : tous les statuts, valeurs écrites.
    const byStatus = screen.getByRole('list', { name: 'Réclamations par statut' });
    expect(within(byStatus).getAllByRole('listitem')).toHaveLength(7);
    expect(within(screen.getByRole('list', { name: 'Réclamations par catégorie' })).getByText('Non classée')).toBeInTheDocument();
    expect(within(screen.getByRole('list', { name: 'Réclamations par service' })).getByText('Livraison')).toBeInTheDocument();

    // Évolution : tableau alternatif (lecteurs d'écran), affichable à l'écran.
    const table = screen.getByRole('table', { name: 'Réclamations créées et résolues par jour' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByRole('rowheader', { name: '2 nov.' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Afficher le tableau' }));
    expect(screen.getByRole('button', { name: 'Masquer le tableau' })).toHaveAttribute('aria-pressed', 'true');

    // Charge des agents.
    expect(screen.getByText(/répartir la charge/)).toBeInTheDocument();
    expect(screen.getByText(/ignore\s+le filtre de période/)).toBeInTheDocument();
    const agents = screen.getByRole('table', { name: 'Charge des agents' });
    const nadia = within(agents).getByRole('row', { name: /Nadia Agent \(n° 12\)/ });
    expect(within(nadia).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      'Affectées (période)3', 'Affectée1', 'En cours0', 'Résolue1', 'Clôturée1', 'Ouvertes actuellement4',
      'Délai moyen de résolution26,5 h',
    ]);
    expect(within(agents).getByRole('rowheader', { name: 'Agent n° 15' })).toBeInTheDocument();
    expect(within(within(agents).getByRole('row', { name: /Agent n° 15/ })).getAllByRole('cell')[6]).toHaveTextContent('—');

    // Lien vers la page IA, sans indicateur IA ici.
    expect(screen.getByRole('link', { name: /page Intelligence artificielle/ })).toHaveAttribute('href', '/admin/ia');

    // Mêmes bornes pour les 4 blocs ; granularité jour.
    for (const path of ['/api/stats/overview', '/api/stats/breakdown', '/api/stats/timeline', '/api/stats/agents']) {
      expect(lastQuery(fetchMock, path).get('from')).toBe('2026-11-01');
      expect(lastQuery(fetchMock, path).get('to')).toBe('2026-11-03');
    }
    expect(lastQuery(fetchMock, '/api/stats/timeline').get('granularity')).toBe('day');
  }, 15000); // nombreuses requêtes par rôle : plus de 5 s quand toute la suite tourne en parallèle

  it('filtre de période : préréglages et période personnalisée validée, conservés dans l’adresse', async () => {
    tokenStorage.set('jeton-admin');
    const fetchMock = mockApi(statsHandlers());
    const user = userEvent.setup();
    renderApp('/admin/statistiques');

    await screen.findByTestId('stat-total');
    const group = screen.getByRole('group', { name: 'Choisir la période' });
    expect(within(group).getByRole('button', { name: '30 jours' })).toHaveAttribute('aria-pressed', 'true');
    const today = isoDay();
    expect(lastQuery(fetchMock, '/api/stats/overview').get('from')).toBe(addDays(today, -29));
    expect(lastQuery(fetchMock, '/api/stats/overview').get('to')).toBe(today);

    await user.click(within(group).getByRole('button', { name: '7 jours' }));
    await waitFor(() => expect(lastQuery(fetchMock, '/api/stats/agents').get('from')).toBe(addDays(today, -6)));
    expect(lastQuery(fetchMock, '/api/stats/overview').get('from')).toBe(addDays(today, -6));
    expect(lastQuery(fetchMock, '/api/stats/breakdown').get('from')).toBe(addDays(today, -6));
    expect(lastQuery(fetchMock, '/api/stats/timeline').get('from')).toBe(addDays(today, -6));
    expect(within(group).getByRole('button', { name: '7 jours' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(within(group).getByRole('button', { name: 'Personnalisée' }));
    const du = await screen.findByLabelText('Du');
    const au = screen.getByLabelText('Au');
    expect(du).toHaveValue(addDays(today, -6));

    // Fin avant le début : refusé, rien n'est demandé.
    const before = callsTo(fetchMock, 'GET', '/api/stats/overview').length;
    await user.clear(du);
    await user.type(du, '2026-06-10');
    await user.clear(au);
    await user.type(au, '2026-06-01');
    await user.click(screen.getByRole('button', { name: 'Appliquer' }));
    expect(screen.getByText('La date de fin doit être égale ou postérieure à la date de début.')).toBeInTheDocument();
    expect(au).toHaveAttribute('aria-invalid', 'true');
    expect(callsTo(fetchMock, 'GET', '/api/stats/overview')).toHaveLength(before);

    // Période valide de plus de 92 jours : par semaine.
    await user.clear(au);
    await user.type(au, '2026-11-20');
    await user.click(screen.getByRole('button', { name: 'Appliquer' }));
    await waitFor(() => expect(lastQuery(fetchMock, '/api/stats/timeline').get('granularity')).toBe('week'));
    expect(lastQuery(fetchMock, '/api/stats/overview').get('from')).toBe('2026-06-10');
    expect(lastQuery(fetchMock, '/api/stats/agents').get('to')).toBe('2026-11-20');
  });

  it('adresse personnalisée invalide : message, aucun appel', async () => {
    tokenStorage.set('jeton-admin');
    const fetchMock = mockApi(statsHandlers());
    renderApp('/admin/statistiques?periode=perso&du=2026-11-05&au=2026-11-01');

    expect(await screen.findByText('La date de fin doit être égale ou postérieure à la date de début.')).toBeInTheDocument();
    expect(callsTo(fetchMock, 'GET', '/api/stats/overview')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Exporter les statistiques (CSV)' })).toBeDisabled();
  });

  it('aucune donnée sur la période : état vide (la charge actuelle reste affichée)', async () => {
    tokenStorage.set('jeton-admin');
    mockApi(statsHandlers({
      'GET /api/stats/overview': { status: 200, body: { ...OVERVIEW, total: 0, open: 0, resolved: 0, closed: 0, rejected: 0, averageResolutionHours: null, resolutionRate: null } },
      'GET /api/stats/agents': { status: 200, body: { ...AGENTS, agents: [AGENTS.agents[1]] } },
    }));
    renderApp(PATH);

    expect(await screen.findByText('Aucune donnée sur cette période')).toBeInTheDocument();
    expect(screen.queryByTestId('stat-total')).not.toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Charge des agents' })).toBeInTheDocument();
  });

  it('agents : numéro à côté du nom, inactifs masqués par défaut avec compteur, graphique limité aux agents avec des ouvertes', async () => {
    tokenStorage.set('jeton-admin');
    mockApi(statsHandlers());
    const user = userEvent.setup();
    renderApp(PATH);

    await screen.findByTestId('stat-total');
    const table = screen.getByRole('table', { name: 'Charge des agents' });
    expect(within(table).getAllByRole('rowheader').map((h) => h.textContent))
      .toEqual(['Nadia Agent (n° 12)', 'Agent n° 15', 'Nadia Agent (n° 31)']);
    expect(screen.getByTestId('agents-hidden')).toHaveTextContent('1 agent masqué');
    const chart = () => screen.getByRole('list', { name: /ouvertes actuellement par agent/ });
    expect(within(chart()).getAllByRole('listitem').map((li) => li.querySelector('.truncate').textContent))
      .toEqual(['Nadia Agent (n° 12)', 'Agent n° 15']);
    expect(screen.getByText(/2 agents sans réclamation ouverte masqués/)).toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Afficher aussi les agents inactifs' }));
    expect(within(screen.getByRole('table', { name: 'Charge des agents' })).getByRole('rowheader', { name: 'Ines Inactive (n° 40)' }))
      .toBeInTheDocument();
    expect(screen.queryByTestId('agents-hidden')).not.toBeInTheDocument();
    expect(within(chart()).getAllByRole('listitem')).toHaveLength(4);

    await user.click(screen.getByRole('checkbox', { name: 'Afficher aussi les agents inactifs' }));
    expect(within(screen.getByRole('table', { name: 'Charge des agents' })).queryByText('Ines Inactive (n° 40)')).not.toBeInTheDocument();
  });

  it('agents : tous inactifs → message, et graphique vide expliqué', async () => {
    tokenStorage.set('jeton-admin');
    mockApi(statsHandlers({ 'GET /api/stats/agents': { status: 200, body: { ...AGENTS, agents: [AGENTS.agents[3]] } } }));
    renderApp(PATH);

    expect(await screen.findByText('Tous les agents sont inactifs')).toBeInTheDocument();
    expect(screen.getByTestId('agents-hidden')).toHaveTextContent('1 agent masqué');
    expect(screen.getByText('Aucun agent n’a de réclamation ouverte.')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Charge des agents' })).not.toBeInTheDocument();
  });

  it('erreur de chargement : « Réessayer » relit les chiffres', async () => {
    tokenStorage.set('jeton-admin');
    let calls = 0;
    mockApi(statsHandlers({
      'GET /api/stats/overview': () => {
        calls += 1;
        return calls === 1
          ? { status: 503, body: { status: 503, message: 'Service temporairement indisponible' } }
          : { status: 200, body: OVERVIEW };
      },
    }));
    const user = userEvent.setup();
    renderApp(PATH);

    expect(await screen.findByRole('alert')).toHaveTextContent('Statistiques indisponibles');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByTestId('stat-total')).toHaveTextContent('6');
  });

  it('export CSV : appel authentifié avec la période, jeton hors de l’URL, fichier adapté à Excel', async () => {
    tokenStorage.set('jeton-admin');
    const csv = '"section","element","indicateur","valeur"\r\n"agent","Agent n° 12","delai_moyen_resolution_heures","26.5"\r\n';
    const fetchMock = mockApi(statsHandlers({
      'GET /api/stats/export.csv': { status: 200, body: new Blob([csv], { type: 'text/csv' }) },
    }));
    const createObjectURL = vi.fn(() => 'blob:csv');
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const user = userEvent.setup();
    renderApp(PATH);

    await screen.findByTestId('stat-total');
    expect(screen.getByText(/désigne les\s+agents par leur/)).toHaveTextContent('numéro');
    await user.click(screen.getByRole('button', { name: 'Exporter les statistiques (CSV)' }));

    expect(await screen.findByText('Export téléchargé.')).toBeInTheDocument();
    const [[url, init]] = callsTo(fetchMock, 'GET', '/api/stats/export.csv');
    expect(new URL(url).search).toBe('?from=2026-11-01&to=2026-11-03');
    expect(url).not.toContain('jeton');
    expect(init.headers.Authorization).toBe('Bearer jeton-admin');
    expect(click).toHaveBeenCalled();
    const savedBlob = createObjectURL.mock.calls[0][0];
    // Blob.text() retire le BOM : on lit les octets.
    expect([...new Uint8Array(await savedBlob.arrayBuffer()).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const saved = await savedBlob.text();
    expect(saved).toContain('"agent";"Agent n° 12";"delai_moyen_resolution_heures";"26,5"');
  });

  it('export en erreur : signalé', async () => {
    tokenStorage.set('jeton-admin');
    mockApi(statsHandlers({
      'GET /api/stats/export.csv': { status: 503, body: { status: 503, message: 'Service temporairement indisponible' } },
    }));
    const user = userEvent.setup();
    renderApp(PATH);

    await screen.findByTestId('stat-total');
    await user.click(screen.getByRole('button', { name: 'Exporter les statistiques (CSV)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Export impossible : Service temporairement indisponible');
  });

  it('resynchronisation : modale explicative, annulation, puis résultat et chiffres relus', async () => {
    tokenStorage.set('jeton-admin');
    const fetchMock = mockApi(statsHandlers({
      'POST /api/stats/admin/resync': () => ({ status: 200, body: { claims: 33, created: 3, updated: 2, unchanged: 28, pages: 1, durationMs: 420 } }),
    }));
    const user = userEvent.setup();
    renderApp(PATH);

    await screen.findByTestId('stat-total');
    await user.click(screen.getByRole('button', { name: 'Resynchroniser' }));
    let dialog = screen.getByRole('alertdialog', { name: 'Resynchroniser les statistiques ?' });
    expect(dialog).toHaveTextContent('relire l’état actuel de toutes les réclamations');
    expect(dialog).toHaveTextContent('corriger d’éventuels écarts');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(callsTo(fetchMock, 'POST', '/api/stats/admin/resync')).toHaveLength(0);

    const loadsBefore = callsTo(fetchMock, 'GET', '/api/stats/overview').length;
    await user.click(screen.getByRole('button', { name: 'Resynchroniser' }));
    dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Resynchroniser' }));

    expect(await screen.findByText('Resynchronisation terminée')).toBeInTheDocument();
    expect(screen.getByText('Resynchronisation terminée').closest('div')).toHaveTextContent('33 réclamations lues : 3 créées, 2 corrigées, 28 déjà à jour');
    expect(screen.getByText(/Resynchronisation terminée : 33 réclamations lues, 3 créées, 2 corrigées\./)).toBeInTheDocument();
    await waitFor(() => expect(callsTo(fetchMock, 'GET', '/api/stats/overview').length).toBe(loadsBefore + 1));
  });

  it('resynchronisation : état « en cours » puis erreur signalée, chiffres inchangés', async () => {
    tokenStorage.set('jeton-admin');
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const fetchMock = mockApi(statsHandlers());
    const base = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url, init = {}) => {
      if (init.method === 'POST' && new URL(url).pathname === '/api/stats/admin/resync') {
        await pending;
        return { ok: false, status: 502, text: async () => JSON.stringify({ status: 502, message: 'claim-service indisponible : resynchronisation interrompue après 0 page(s)' }) };
      }
      return base(url, init);
    });
    const user = userEvent.setup();
    renderApp(PATH);

    await screen.findByTestId('stat-total');
    await user.click(screen.getByRole('button', { name: 'Resynchroniser' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Resynchroniser' }));

    expect(await screen.findByText(/Resynchronisation en cours/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Resynchroniser' })).toBeDisabled();
    release();

    const alerts = await screen.findAllByRole('alert');
    expect(alerts.some((a) => a.textContent.includes('Resynchronisation impossible'))).toBe(true);
    expect(screen.getByText('Resynchronisation impossible').closest('div')).toHaveTextContent('claim-service indisponible');
    expect(screen.getByTestId('stat-total')).toHaveTextContent('6');
    expect(screen.getByRole('button', { name: 'Resynchroniser' })).toBeEnabled();
  });

  it.each([['agent', AGENT], ['client', CLIENT]])('un %s qui tape l’adresse est refoulé (403), sans appel aux statistiques ni entrée de menu', async (_, user) => {
    tokenStorage.set('jeton');
    const fetchMock = mockApi({ ...me(user) });
    renderApp('/admin/statistiques');

    expect(await screen.findByRole('heading', { name: /accès refusé/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Statistiques' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.startsWith('/api/stats'))).toHaveLength(0);
  });

  it('l’admin a l’entrée « Statistiques » dans le menu et le fil d’Ariane', async () => {
    tokenStorage.set('jeton-admin');
    mockApi(statsHandlers());
    renderApp(PATH);

    await screen.findByTestId('stat-total');
    const nav = screen.getByRole('navigation', { name: 'Navigation principale' });
    expect(within(nav).getByRole('link', { name: 'Statistiques' })).toHaveAttribute('href', '/admin/statistiques');
    const crumbs = screen.getByRole('navigation', { name: /fil d’ariane|fil d'ariane/i });
    expect(within(crumbs).getByText('Statistiques')).toBeInTheDocument();
  });
});
