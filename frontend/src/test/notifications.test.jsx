import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { tokenStorage } from '../auth/tokenStorage';
import { NOTIFICATION_POLLING } from '../notifications/NotificationsContext';
import { badgeLabel } from '../notifications/notificationTypes';
import { CLIENT, claimDetail, mockApi, renderApp } from './utils';

const DEFAULT_POLLING = { ...NOTIFICATION_POLLING };

/** Notification au format du notification-service (Dtos.NotificationResponse). */
function notification(id, overrides = {}) {
  return {
    id,
    type: 'CLAIM_CREATED',
    message: `Notification ${id}`,
    claimId: 42,
    claimStatus: 'NEW',
    read: false,
    createdAt: new Date(Date.now() - 5 * 60_000).toISOString(),
    readAt: null,
    ...overrides,
  };
}

function page(content, { page: number = 0, size = 10, totalElements = content.length } = {}) {
  return { content, page: number, size, totalElements, totalPages: Math.max(1, Math.ceil(totalElements / size)) };
}

/**
 * Fausse API des notifications avec un état modifiable : `store.items` (plus récentes d'abord) ;
 * le compteur et les marquages sont calculés comme par le serveur. `store.down` = service arrêté (503).
 */
function notificationApi(store, extra = {}) {
  const unavailable = { status: 503, body: { status: 503, message: 'Service temporairement indisponible.' } };
  return mockApi({
    'GET /api/auth/me': { status: 200, body: CLIENT },
    'GET /api/notifications/unread-count': () => (store.down ? unavailable : { status: 200, body: { count: store.items.filter((n) => !n.read).length } }),
    'GET /api/notifications': (_init, url) => {
      if (store.down) return unavailable;
      const read = url.searchParams.get('read');
      const size = Number(url.searchParams.get('size') ?? 10);
      const number = Number(url.searchParams.get('page') ?? 0);
      const all = store.items.filter((n) => read === null || String(n.read) === read);
      return { status: 200, body: page(all.slice(number * size, number * size + size), { page: number, size, totalElements: all.length }) };
    },
    'PATCH /api/notifications/read-all': () => {
      const unread = store.items.filter((n) => !n.read);
      unread.forEach((n) => { n.read = true; n.readAt = new Date().toISOString(); });
      return { status: 200, body: { updated: unread.length } };
    },
    ...Object.fromEntries(store.items.map((n) => [`PATCH /api/notifications/${n.id}/read`, () => {
      n.read = true;
      return { status: 200, body: n };
    }])),
    ...extra,
  });
}

const calls = (fetchMock, method, path) =>
  fetchMock.mock.calls.filter(([url, init = {}]) => (init.method ?? 'GET') === method && new URL(url).pathname === path);

async function bell() {
  return screen.findByRole('button', { name: /^Notifications/ });
}

describe('Cloche des notifications', () => {
  beforeEach(() => tokenStorage.set('jeton'));
  afterEach(() => Object.assign(NOTIFICATION_POLLING, DEFAULT_POLLING));

  it('pastille : nombre de non lues, plafonné à « 9+ »', () => {
    expect(badgeLabel(0)).toBeNull();
    expect(badgeLabel(1)).toBe('1');
    expect(badgeLabel(9)).toBe('9');
    expect(badgeLabel(10)).toBe('9+');
    expect(badgeLabel(250)).toBe('9+');
  });

  it('affiche le compteur dans la pastille et l’annonce dans le nom de la cloche', async () => {
    const store = { items: [notification(3), notification(2), notification(1, { read: true })] };
    notificationApi(store);
    renderApp('/profil');

    expect(await screen.findByRole('button', { name: 'Notifications, 2 non lues' })).toBeInTheDocument();
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('2');
  });

  it('au-delà de 9 non lues, la pastille affiche « 9+ » et le nom le nombre exact', async () => {
    const store = { items: Array.from({ length: 12 }, (_, i) => notification(12 - i)) };
    notificationApi(store);
    renderApp('/profil');

    expect(await screen.findByRole('button', { name: 'Notifications, 12 non lues' })).toBeInTheDocument();
    expect(screen.getByTestId('notification-badge')).toHaveTextContent('9+');
  });

  it('panneau : dernières notifications, non lues annoncées, Échap referme et rend le focus', async () => {
    const store = {
      items: [
        notification(2, { type: 'CLAIM_ASSIGNED', message: 'Votre réclamation « Facture » a été affectée.' }),
        notification(1, { read: true, message: 'Votre réclamation « Facture » a bien été enregistrée.' }),
      ],
    };
    notificationApi(store);
    const user = userEvent.setup();
    renderApp('/profil');

    const button = await screen.findByRole('button', { name: 'Notifications, 1 non lue' });
    await user.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');

    // Nom accessible exact (espace entre le titre et le compteur, malgré la seule marge visuelle).
    const panel = screen.getByRole('dialog', { name: 'Notifications 1 non lue' });
    expect(panel).toHaveFocus();
    const items = await within(panel).findAllByRole('button', { name: /Votre réclamation/ });
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAccessibleName(/^Non lue : Affectation\./);
    expect(items[1]).not.toHaveAccessibleName(/Non lue/);
    expect(within(panel).getAllByText('il y a 5 min')).toHaveLength(2);

    // Flèches entre les notifications.
    await user.keyboard('{ArrowDown}');
    expect(items[0]).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(items[1]).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /Notifications/ })).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('clic sur une notification : marquée comme lue et ouverture de la réclamation', async () => {
    const store = { items: [notification(5, { claimId: 42, message: 'Votre réclamation « Facture erronée » a été résolue.' })] };
    const fetchMock = notificationApi(store, {
      'GET /api/claims/42': { status: 200, body: claimDetail({ status: 'RESOLVED' }) },
    });
    const user = userEvent.setup();
    renderApp('/profil');

    await user.click(await screen.findByRole('button', { name: 'Notifications, 1 non lue' }));
    await user.click(await screen.findByRole('button', { name: /a été résolue/ }));

    expect(await screen.findByRole('heading', { name: /Facture erronée/ })).toBeInTheDocument();
    expect(calls(fetchMock, 'PATCH', '/api/notifications/5/read')).toHaveLength(1);
    expect(await screen.findByRole('button', { name: 'Notifications, aucune non lue' })).toBeInTheDocument();
    expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
  });

  it('« Tout marquer comme lu » dans le panneau remet le compteur à zéro', async () => {
    const store = { items: [notification(3), notification(2), notification(1)] };
    const fetchMock = notificationApi(store);
    const user = userEvent.setup();
    renderApp('/profil');

    await user.click(await screen.findByRole('button', { name: 'Notifications, 3 non lues' }));
    const panel = screen.getByRole('dialog', { name: /Notifications/ });
    await within(panel).findAllByRole('button', { name: /^Non lue/ });
    await user.click(within(panel).getByRole('button', { name: 'Tout marquer comme lu' }));

    expect(calls(fetchMock, 'PATCH', '/api/notifications/read-all')).toHaveLength(1);
    await waitFor(() => expect(within(panel).queryAllByRole('button', { name: /^Non lue/ })).toHaveLength(0));
    expect(within(panel).getByRole('button', { name: 'Tout marquer comme lu' })).toBeDisabled();
    expect(screen.queryByTestId('notification-badge')).not.toBeInTheDocument();
  });

  it('service indisponible : cloche en état dégradé, application utilisable, « Réessayer » dans le panneau', async () => {
    const store = { down: true, items: [notification(1, { message: 'Votre réclamation a été classée.' })] };
    notificationApi(store);
    const user = userEvent.setup();
    renderApp('/profil');

    const button = await screen.findByRole('button', { name: 'Notifications (service indisponible)' });
    // Le reste de l'application fonctionne.
    expect(screen.getByRole('heading', { name: 'Mon profil' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(button);
    const panel = screen.getByRole('dialog', { name: 'Notifications indisponibles' });
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Notifications indisponibles');

    store.down = false;
    await user.click(within(panel).getByRole('button', { name: 'Réessayer' }));
    expect(await within(panel).findByRole('button', { name: /a été classée/ })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Notifications, 1 non lue' })).toBeInTheDocument();
  });

  it('rafraîchissement périodique : nouvelle notification → pastille mise à jour et toast discret', async () => {
    NOTIFICATION_POLLING.interval = 40;
    const store = { items: [notification(1, { read: true })] };
    notificationApi(store);
    renderApp('/profil');

    await screen.findByRole('button', { name: 'Notifications, aucune non lue' });
    // Aucun toast pour l'existant au démarrage.
    expect(screen.queryByText('Notification 1')).not.toBeInTheDocument();

    store.items.unshift(notification(2, { message: 'La réclamation « Facture » vous a été affectée.' }));
    expect(await screen.findByRole('button', { name: 'Notifications, 1 non lue' })).toBeInTheDocument();
    const region = screen.getByRole('region', { name: 'Messages' });
    expect(await within(region).findByRole('status')).toHaveTextContent('La réclamation « Facture » vous a été affectée.');
  });

  it('notifications déjà non lues au démarrage : pas de toast ; ensuite au plus 3 toasts, sinon un résumé', async () => {
    NOTIFICATION_POLLING.interval = 40;
    const store = { items: [notification(1)] };
    notificationApi(store);
    renderApp('/profil');

    await screen.findByRole('button', { name: 'Notifications, 1 non lue' });
    const region = screen.getByRole('region', { name: 'Messages' });
    expect(within(region).queryByRole('status')).not.toBeInTheDocument();

    // 5 arrivées d'un coup : un seul toast de résumé.
    store.items.unshift(...[6, 5, 4, 3, 2].map((id) => notification(id)));
    await screen.findByRole('button', { name: 'Notifications, 6 non lues' });
    expect(await within(region).findByRole('status')).toHaveTextContent('5 nouvelles notifications');
    expect(within(region).getAllByRole('status')).toHaveLength(1);
  });

  it('onglet caché : plus d’appel ; retour sur l’onglet : compteur relu tout de suite', async () => {
    NOTIFICATION_POLLING.interval = 40;
    let visibility = 'visible';
    const descriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
    try {
      const store = { items: [] };
      const fetchMock = notificationApi(store);
      renderApp('/profil');
      await screen.findByRole('button', { name: 'Notifications, aucune non lue' });
      await waitFor(() => expect(calls(fetchMock, 'GET', '/api/notifications/unread-count').length).toBeGreaterThan(1));

      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((resolve) => setTimeout(resolve, 60));
      const whileHidden = calls(fetchMock, 'GET', '/api/notifications/unread-count').length;
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(calls(fetchMock, 'GET', '/api/notifications/unread-count')).toHaveLength(whileHidden);

      NOTIFICATION_POLLING.interval = 60_000; // seul le retour sur l'onglet peut déclencher l'appel
      store.items.unshift(notification(9));
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(await screen.findByRole('button', { name: 'Notifications, 1 non lue' })).toBeInTheDocument();
      expect(calls(fetchMock, 'GET', '/api/notifications/unread-count')).toHaveLength(whileHidden + 1);
    } finally {
      delete document.visibilityState;
      if (descriptor) Object.defineProperty(Document.prototype, 'visibilityState', descriptor);
    }
  });

  it('service en panne : les nouvelles tentatives s’espacent', async () => {
    NOTIFICATION_POLLING.interval = 20;
    NOTIFICATION_POLLING.maxBackoff = 10_000;
    const store = { down: true, items: [] };
    const fetchMock = notificationApi(store);
    renderApp('/profil');

    await screen.findByRole('button', { name: 'Notifications (service indisponible)' });
    await new Promise((resolve) => setTimeout(resolve, 300));
    // Délais 40, 80, 160 ms… : au plus 4 appels en 300 ms (contre 15 à rythme constant).
    expect(calls(fetchMock, 'GET', '/api/notifications/unread-count').length).toBeLessThanOrEqual(4);
  });
});

describe('Page Notifications', () => {
  beforeEach(() => tokenStorage.set('jeton'));

  it('liste paginée, filtre « Non lues » dans l’URL et état vide', async () => {
    const store = {
      items: [
        ...Array.from({ length: 11 }, (_, i) => notification(20 - i, { read: true, message: `Lue ${20 - i}` })),
      ],
    };
    const fetchMock = notificationApi(store);
    const user = userEvent.setup();
    renderApp('/notifications');

    expect(await screen.findByRole('heading', { name: 'Notifications', level: 1 })).toBeInTheDocument();
    const list = screen.getByRole('region', { name: 'Liste des notifications' });
    expect(await within(list).findAllByRole('button', { name: /Lue \d+/ })).toHaveLength(10);
    expect(screen.getByText('Page 1 sur 2 · 11 notifications')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Suivante' }));
    expect(await within(list).findByRole('button', { name: /Lue 10/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Non lues' }));
    expect(screen.getByRole('button', { name: 'Non lues' })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('Aucune notification non lue')).toBeInTheDocument();
    const last = calls(fetchMock, 'GET', '/api/notifications').at(-1)[0];
    expect(new URL(last).searchParams.get('read')).toBe('false');
    expect(new URL(last).searchParams.get('page')).toBe('0');
  });

  it('« Marquer comme lue » sans quitter la page, puis « Tout marquer comme lu »', async () => {
    const store = { items: [notification(3, { message: 'Trois' }), notification(2, { message: 'Deux' }), notification(1, { message: 'Un' })] };
    const fetchMock = notificationApi(store);
    const user = userEvent.setup();
    renderApp('/notifications?filtre=non-lues');

    await user.click(await screen.findByRole('button', { name: 'Marquer comme lue : Trois' }));
    expect(calls(fetchMock, 'PATCH', '/api/notifications/3/read')).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Trois/ })).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: 'Notifications, 2 non lues' })).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Tout marquer comme lu' })[0]);
    expect(await screen.findByText('2 notifications marquées comme lues.')).toBeInTheDocument();
    expect(await screen.findByText('Aucune notification non lue')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Notifications, aucune non lue' })).toBeInTheDocument();
  });

  it('clic sur une notification de la page : ouvre la bonne réclamation', async () => {
    const store = { items: [notification(7, { claimId: 42, message: 'Nouveau commentaire sur « Facture erronée ».', type: 'NEW_COMMENT' })] };
    const fetchMock = notificationApi(store, { 'GET /api/claims/42': { status: 200, body: claimDetail() } });
    const user = userEvent.setup();
    renderApp('/notifications');

    const list = await screen.findByRole('region', { name: 'Liste des notifications' });
    await user.click(await within(list).findByRole('button', { name: /^Non lue : Nouveau commentaire\./ }));
    expect(await screen.findByRole('heading', { name: /Facture erronée/ })).toBeInTheDocument();
    expect(calls(fetchMock, 'PATCH', '/api/notifications/7/read')).toHaveLength(1);
  });

  it('erreur de chargement : message et « Réessayer »', async () => {
    const store = { down: true, items: [notification(1, { message: 'Revenue' })] };
    notificationApi(store);
    const user = userEvent.setup();
    renderApp('/notifications');

    const list = await screen.findByRole('region', { name: 'Liste des notifications' });
    expect(await within(list).findByRole('alert')).toHaveTextContent('Notifications indisponibles');
    expect(screen.getByRole('button', { name: 'Tout marquer comme lu' })).toBeDisabled();

    store.down = false;
    await user.click(within(list).getByRole('button', { name: 'Réessayer' }));
    expect(await within(list).findByRole('button', { name: /^Non lue : .*Revenue/ })).toBeInTheDocument();
  });
});
