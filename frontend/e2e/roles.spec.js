// Refus d'accès selon le rôle : pages (interface) et API (gateway).
import { test, expect } from '@playwright/test';
import { RUN_ID, adminAccount, api, createAgent, createClient, loginUi } from './support/platform.js';

test('un client ne peut ouvrir ni l’administration ni les statistiques', async ({ page }) => {
  const client = await createClient('E2E Client Rôles');
  await loginUi(page, client.email, client.password);
  for (const path of ['/admin/utilisateurs', '/admin/statistiques', '/admin/ia', '/admin/referentiels']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Accès refusé' })).toBeVisible();
  }
});

test('un agent ne peut pas ouvrir les statistiques ni la gestion des utilisateurs', async ({ page }) => {
  const admin = await adminAccount();
  const agent = await createAgent(admin.token, `E2E Agent Rôles ${RUN_ID}`);
  await loginUi(page, agent.email, agent.password);
  for (const path of ['/admin/statistiques', '/admin/utilisateurs']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Accès refusé' })).toBeVisible();
  }
  // Mais il voit la liste des réclamations.
  await page.goto('/reclamations');
  await expect(page.getByRole('heading', { name: 'Accès refusé' })).toHaveCount(0);
});

test('la gateway refuse les appels selon le rôle (401 / 403)', async () => {
  const admin = await adminAccount();
  const client = await createClient('E2E Client API');
  const agent = await createAgent(admin.token, `E2E Agent API ${RUN_ID}`);

  expect((await api('GET', '/api/claims', null)).status).toBe(401);
  expect((await api('GET', '/api/claims', 'jeton.invalide.xyz')).status).toBe(401);
  expect((await api('GET', '/api/stats/overview', client.token)).status).toBe(403);
  expect((await api('GET', '/api/stats/overview', agent.token)).status).toBe(403);
  expect((await api('GET', '/api/auth/admin/users', agent.token)).status).toBe(403);
  expect((await api('GET', '/api/claims/categories', client.token)).status).toBe(403);
  expect((await api('GET', '/api/stats/overview', admin.token)).status).toBe(200);
});
