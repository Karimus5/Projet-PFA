import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SseParser } from '../api/claimStream';
import { tokenStorage } from '../auth/tokenStorage';
import { LIVE_SETTINGS } from '../claims/useClaimLiveUpdates';
import { AGENT, CLIENT, assignedClaim, claimDetail, mockApi, renderApp } from './utils';

const DEFAULTS = { ...LIVE_SETTINGS };
const STREAM_PATH = /\/api\/claims\/(\d+)\/stream$/;

const comment = (id, content, overrides = {}) => ({
  id, content, internal: false, authorId: AGENT.id, authorRole: 'AGENT', createdAt: '2026-11-10T10:00:00Z', ...overrides,
});

/**
 * Faux flux SSE contrôlé par le test : send(event, data), ping(), end() (fermeture par le serveur),
 * fail() (coupure réseau). `aborted` = fermé par le frontend (AbortController).
 */
function fakeStream() {
  const queue = [];
  let waiting = null;
  let ended = false;
  const stream = {
    aborted: false,
    headers: null,
    url: null,
    push(text) {
      if (waiting) {
        const { resolve } = waiting;
        waiting = null;
        resolve({ value: text, done: false });
      } else {
        queue.push(text);
      }
    },
    send(event, data) {
      stream.push(`event:${event}\ndata:${JSON.stringify(data)}\n\n`);
    },
    ping() {
      stream.push(':ping\n\n');
    },
    end() {
      ended = true;
      if (waiting) {
        waiting.resolve({ value: undefined, done: true });
        waiting = null;
      }
    },
    fail() {
      waiting?.reject(new TypeError('network error'));
      waiting = null;
    },
    attach(signal) {
      signal?.addEventListener('abort', () => {
        stream.aborted = true;
        waiting?.reject(new DOMException('Aborted', 'AbortError'));
        waiting = null;
      });
    },
    response: {
      ok: true,
      status: 200,
      text: async () => '',
      body: {
        getReader: () => ({
          read: () => new Promise((resolve, reject) => {
            if (queue.length > 0) resolve({ value: queue.shift(), done: false });
            else if (ended) resolve({ value: undefined, done: true });
            else waiting = { resolve, reject };
          }),
          releaseLock() {},
        }),
      },
    },
  };
  return stream;
}

/**
 * API simulée + flux : `streams` = réponses successives des ouvertures de flux (fakeStream() ou
 * { status } pour un refus). Au-delà de la liste : 503. Renvoie { fetchMock, opened }.
 */
function liveApi(handlers, streams) {
  const base = mockApi(handlers);
  const opened = [];
  const fetchMock = vi.fn(async (url, init = {}) => {
    if (STREAM_PATH.test(new URL(url).pathname)) {
      const next = streams.shift() ?? { status: 503 };
      opened.push({ url, init, next });
      if (next.response) {
        next.headers = init.headers;
        next.url = url;
        next.attach(init.signal);
        return next.response;
      }
      return { ok: false, status: next.status, text: async () => JSON.stringify({ status: next.status, message: 'Refusé' }) };
    }
    return base(url, init);
  });
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, opened };
}

const detailReads = (fetchMock) =>
  fetchMock.mock.calls.filter(([url, init = {}]) => (init.method ?? 'GET') === 'GET' && new URL(url).pathname === '/api/claims/42');

describe('Analyse du flux SSE', () => {
  it('découpe les événements, même coupés en morceaux, avec \\n ou \\r\\n, et signale les pings', () => {
    const parser = new SseParser();
    expect(parser.push('event:comment-added\r\ndata:{"type":"comment-added",')).toEqual([]);
    const events = parser.push('"claimId":42,"itemId":7}\r\n\r\n:ping\n\nevent: ready\ndata: {"claimId":42}\n\n');
    expect(events).toEqual([
      { event: 'comment-added', data: '{"type":"comment-added","claimId":42,"itemId":7}', comment: false },
      { event: null, data: 'ping', comment: true },
      { event: 'ready', data: '{"claimId":42}', comment: false },
    ]);
  });
});

describe('Détail en direct', () => {
  beforeEach(() => {
    tokenStorage.set('jeton-client');
    Object.assign(LIVE_SETTINGS, { backoffBase: 20, backoffMax: 80, debounce: 10, pollInterval: 60, streamRetry: 60_000, hiddenClose: 60_000 });
  });
  afterEach(() => {
    Object.assign(LIVE_SETTINGS, DEFAULTS);
  });

  it('ouvre le flux avec le jeton dans l’en-tête (jamais dans l’URL) et affiche « En direct »', async () => {
    const stream = fakeStream();
    liveApi({ 'GET /api/auth/me': { status: 200, body: CLIENT }, 'GET /api/claims/42': { status: 200, body: claimDetail() } }, [stream]);
    renderApp('/reclamations/42');

    await screen.findByRole('heading', { name: 'Facture erronée' });
    await waitFor(() => expect(stream.headers).not.toBeNull());
    expect(stream.headers.Authorization).toBe('Bearer jeton-client');
    expect(stream.url).not.toContain('jeton');
    act(() => stream.send('ready', { claimId: 42 }));
    expect(await screen.findByText('En direct')).toBeInTheDocument();
    // Indicateur annoncé poliment aux lecteurs d'écran.
    expect(screen.getByText('En direct').closest('[role="status"]')).toHaveAttribute('aria-live', 'polite');
  });

  it('un événement relit seulement le détail et affiche le nouveau commentaire, sans écran de chargement', async () => {
    const stream = fakeStream();
    let current = claimDetail();
    const { fetchMock } = liveApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': () => ({ status: 200, body: current }),
    }, [stream]);
    renderApp('/reclamations/42');
    await screen.findByRole('heading', { name: 'Facture erronée' });
    act(() => stream.send('ready', { claimId: 42 }));
    await screen.findByText('En direct');
    const readsBefore = detailReads(fetchMock).length;
    const callsBefore = fetchMock.mock.calls.length;

    current = claimDetail({ comments: [comment(7, 'Nous vérifions votre facture.')] });
    act(() => stream.send('comment-added', { type: 'comment-added', claimId: 42, itemId: 7 }));

    expect(await screen.findByText('Nous vérifions votre facture.')).toBeInTheDocument();
    expect(detailReads(fetchMock)).toHaveLength(readsBefore + 1);
    // Une seule requête de plus : le détail (rien d'autre n'est rechargé).
    expect(fetchMock.mock.calls.length).toBe(callsBefore + 1);
    expect(screen.queryByLabelText('Chargement de la réclamation…')).not.toBeInTheDocument();
  });

  it('le texte en cours de saisie est conservé quand un commentaire arrive', async () => {
    const stream = fakeStream();
    let current = claimDetail();
    liveApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': () => ({ status: 200, body: current }),
    }, [stream]);
    const user = userEvent.setup();
    renderApp('/reclamations/42');
    await screen.findByRole('heading', { name: 'Facture erronée' });
    act(() => stream.send('ready', { claimId: 42 }));

    const field = screen.getByLabelText('Votre message');
    await user.type(field, 'Brouillon en cours');
    current = claimDetail({ status: 'CLASSIFIED', comments: [comment(8, 'Réponse de l’agent')] });
    act(() => {
      stream.send('status-changed', { type: 'status-changed', claimId: 42 });
      stream.send('comment-added', { type: 'comment-added', claimId: 42, itemId: 8 });
    });

    expect(await screen.findByText('Réponse de l’agent')).toBeInTheDocument();
    expect(screen.getByLabelText('Votre message')).toHaveValue('Brouillon en cours');
  });

  it('son propre commentaire n’apparaît qu’une fois, même quand l’événement revient', async () => {
    const stream = fakeStream();
    let current = claimDetail();
    const mine = comment(9, 'Merci pour votre retour', { authorId: CLIENT.id, authorRole: 'CLIENT' });
    liveApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': () => ({ status: 200, body: current }),
      'POST /api/claims/42/comments': () => {
        current = claimDetail({ comments: [mine] });
        return { status: 201, body: mine };
      },
    }, [stream]);
    const user = userEvent.setup();
    renderApp('/reclamations/42');
    await screen.findByRole('heading', { name: 'Facture erronée' });
    act(() => stream.send('ready', { claimId: 42 }));

    await user.type(screen.getByLabelText('Votre message'), 'Merci pour votre retour');
    await user.click(screen.getByRole('button', { name: 'Envoyer le commentaire' }));
    await screen.findByText('Merci pour votre retour', { selector: 'p' });
    act(() => stream.send('comment-added', { type: 'comment-added', claimId: 42, itemId: 9 }));
    await new Promise((resolve) => setTimeout(resolve, 60));

    const list = screen.getByRole('list', { name: 'Liste des commentaires' });
    expect(within(list).getAllByText('Merci pour votre retour')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Nouveau message' })).not.toBeInTheDocument();
  });

  it('nouveau message hors de vue : bouton « Nouveau message » au lieu d’un défilement forcé', async () => {
    const stream = fakeStream();
    let current = claimDetail();
    liveApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': () => ({ status: 200, body: current }),
    }, [stream]);
    const user = userEvent.setup();
    renderApp('/reclamations/42');
    await screen.findByRole('heading', { name: 'Facture erronée' });
    act(() => stream.send('ready', { claimId: 42 }));
    await screen.findByText('En direct');

    // L'utilisateur lit plus haut : la fin de la liste est sous l'écran.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 5000, bottom: 5100, left: 0, right: 0, width: 0, height: 100 });
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    current = claimDetail({ comments: [comment(10, 'Pouvez-vous envoyer la facture ?')] });
    act(() => stream.send('comment-added', { type: 'comment-added', claimId: 42, itemId: 10 }));

    const button = await screen.findByRole('button', { name: 'Nouveau message' });
    expect(scrollSpy).not.toHaveBeenCalled();
    await user.click(button);
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Nouveau message' })).not.toBeInTheDocument();
    delete Element.prototype.scrollIntoView;
  });

  it('fin de liste visible : défilement doux vers le nouveau message', async () => {
    const stream = fakeStream();
    let current = claimDetail();
    liveApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': () => ({ status: 200, body: current }),
    }, [stream]);
    renderApp('/reclamations/42');
    await screen.findByRole('heading', { name: 'Facture erronée' });
    act(() => stream.send('ready', { claimId: 42 }));
    await screen.findByText('En direct');

    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;
    current = claimDetail({ comments: [comment(11, 'Remboursement effectué.')] });
    act(() => stream.send('comment-added', { type: 'comment-added', claimId: 42, itemId: 11 }));

    await screen.findByText('Remboursement effectué.');
    await waitFor(() => expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'nearest' }));
    expect(screen.queryByRole('button', { name: 'Nouveau message' })).not.toBeInTheDocument();
    delete Element.prototype.scrollIntoView;
  });

  it('reconnexion automatique après une coupure, puis relecture complète', async () => {
    const first = fakeStream();
    const second = fakeStream();
    const { fetchMock, opened } = liveApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': { status: 200, body: claimDetail() },
    }, [first, second]);
    renderApp('/reclamations/42');
    await screen.findByRole('heading', { name: 'Facture erronée' });
    act(() => first.send('ready', { claimId: 42 }));
    await screen.findByText('En direct');

    act(() => first.fail()); // claim-service arrêté
    expect(await screen.findByText('Connexion…')).toBeInTheDocument();
    await waitFor(() => expect(opened).toHaveLength(2));
    const reads = detailReads(fetchMock).length;
    act(() => second.send('ready', { claimId: 42 }));
    expect(await screen.findByText('En direct')).toBeInTheDocument();
    // Rien n'est manqué : le détail est relu à la reconnexion.
    await waitFor(() => expect(detailReads(fetchMock).length).toBe(reads + 1));
  });

  it('flux indisponible plusieurs fois : actualisation périodique (onglet visible seulement)', async () => {
    let visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    try {
      const { fetchMock, opened } = liveApi({
        'GET /api/auth/me': { status: 200, body: CLIENT },
        'GET /api/claims/42': { status: 200, body: claimDetail() },
      }, [{ status: 503 }, { status: 503 }, { status: 503 }]);
      renderApp('/reclamations/42');
      await screen.findByRole('heading', { name: 'Facture erronée' });

      expect(await screen.findByText('Actualisation périodique')).toBeInTheDocument();
      expect(opened).toHaveLength(LIVE_SETTINGS.maxFailures);
      const reads = detailReads(fetchMock).length;
      await waitFor(() => expect(detailReads(fetchMock).length).toBeGreaterThanOrEqual(reads + 2));

      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      const hiddenReads = detailReads(fetchMock).length;
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(detailReads(fetchMock)).toHaveLength(hiddenReads);
    } finally {
      delete document.visibilityState;
    }
  });

  it('quitter la page ferme le flux', async () => {
    const stream = fakeStream();
    liveApi({
      'GET /api/auth/me': { status: 200, body: CLIENT },
      'GET /api/claims/42': { status: 200, body: claimDetail() },
      'GET /api/claims': { status: 200, body: { content: [], page: 0, size: 10, totalElements: 0, totalPages: 0 } },
    }, [stream]);
    const user = userEvent.setup();
    renderApp('/reclamations/42');
    await screen.findByRole('heading', { name: 'Facture erronée' });
    act(() => stream.send('ready', { claimId: 42 }));
    await screen.findByText('En direct');

    await user.click(screen.getByRole('link', { name: 'Retour à la liste' }));
    await screen.findByRole('heading', { name: 'Mes réclamations' });
    // Nettoyage du démontage : appliqué par React juste après l'affichage de la nouvelle page.
    await waitFor(() => expect(stream.aborted).toBe(true));
  });

  it('onglet caché longtemps : flux fermé, tout est relu et le flux rouvert au retour', async () => {
    LIVE_SETTINGS.hiddenClose = 50;
    let visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    try {
      const first = fakeStream();
      const second = fakeStream();
      const { fetchMock, opened } = liveApi({
        'GET /api/auth/me': { status: 200, body: CLIENT },
        'GET /api/claims/42': { status: 200, body: claimDetail() },
      }, [first, second]);
      renderApp('/reclamations/42');
      await screen.findByRole('heading', { name: 'Facture erronée' });
      act(() => first.send('ready', { claimId: 42 }));
      await screen.findByText('En direct');

      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(await screen.findByText('En pause')).toBeInTheDocument();
      expect(first.aborted).toBe(true);

      const reads = detailReads(fetchMock).length;
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await waitFor(() => expect(opened).toHaveLength(2));
      await waitFor(() => expect(detailReads(fetchMock).length).toBeGreaterThan(reads));
    } finally {
      delete document.visibilityState;
    }
  });

  it('accès retiré pendant la consultation : la page affiche « introuvable »', async () => {
    tokenStorage.set('jeton-agent');
    const stream = fakeStream();
    let visible = true;
    liveApi({
      'GET /api/auth/me': { status: 200, body: AGENT },
      'GET /api/claims/42': () => (visible
        ? { status: 200, body: assignedClaim('ASSIGNED') }
        : { status: 404, body: { status: 404, message: 'Réclamation introuvable : 42' } }),
      'GET /api/claims/categories': { status: 200, body: [] },
      'GET /api/claims/services': { status: 200, body: [] },
    }, [stream]);
    renderApp('/reclamations/42');
    await screen.findByRole('heading', { name: 'Facture erronée' });
    act(() => stream.send('ready', { claimId: 42 }));
    await screen.findByText('En direct');

    visible = false;
    act(() => {
      stream.send('access-revoked', { reason: 'access-revoked' });
      stream.end();
    });
    expect(await screen.findByRole('heading', { name: 'Réclamation introuvable' })).toBeInTheDocument();
  });
});
