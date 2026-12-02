// Notifications (BF10) : événement RabbitMQ → notification-service → cloche → détail.
import { test, expect } from '@playwright/test';
import { RUN_ID, adminAccount, api, createAgent, createAssignedClaim, createClient, loginUi, waitUntil } from './support/platform.js';

test('le client reçoit une notification d’affectation et l’ouvre depuis la cloche', async ({ page }) => {
  const admin = await adminAccount();
  const client = await createClient('E2E Client Notifications');
  const agent = await createAgent(admin.token, `E2E Agent Notifications ${RUN_ID}`);
  const claim = await createAssignedClaim(client, admin.token, agent);

  // Les notifications arrivent de façon asynchrone (RabbitMQ, dans l'ordre) : accusé de réception,
  // classement éventuel, puis affectation. On attend la DERNIÈRE (affectation) avant de compter.
  await waitUntil(async () => {
    const r = await api('GET', '/api/notifications?size=10', client.token);
    return r.body?.content?.some((n) => n.type === 'CLAIM_ASSIGNED' && n.claimId === claim.id);
  }, { message: 'notification d’affectation du client' });
  const unread = (await api('GET', '/api/notifications/unread-count', client.token)).body.count;
  // L'agent est notifié de l'affectation.
  await waitUntil(async () => (await api('GET', '/api/notifications/unread-count', agent.token)).body?.count >= 1,
    { message: 'notification de l’agent' });

  await loginUi(page, client.email, client.password);
  const bell = page.getByRole('button', { name: /^Notifications, / });
  await expect(bell).toHaveAccessibleName(new RegExp(`${unread} non lue`));
  await bell.click();
  const panel = page.getByRole('dialog', { name: `Notifications ${unread} non lues`, exact: true });
  await expect(panel).toBeVisible();
  const item = panel.getByRole('button', { name: /Affectation/ }).first();
  await item.click();
  await expect(page).toHaveURL(new RegExp(`/reclamations/${claim.id}$`));

  await waitUntil(async () => (await api('GET', '/api/notifications/unread-count', client.token)).body?.count === unread - 1,
    { message: 'notification marquée comme lue' });
});
