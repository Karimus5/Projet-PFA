// Classement par l'IA (BF14, BF16-BF20) : visible et confirmable par le staff, discret pour le client.
import { test, expect } from '@playwright/test';
import { RUN_ID, TEXTS, adminAccount, aiAvailable, apiOk, createClient, loginUi } from './support/platform.js';

test.beforeEach(async () => {
  test.skip(!(await aiAvailable()), 'Service IA arrêté (http://127.0.0.1:8000/health)');
});

test('classement automatique : badge pour le client, panneau et confirmation pour l’admin', async ({ browser }) => {
  const admin = await adminAccount();
  const client = await createClient('E2E Client IA');
  const title = `${TEXTS.billing.title} (${RUN_ID} IA)`;
  const claim = await apiOk('POST', '/api/claims', client.token, { title, description: TEXTS.billing.description });
  expect(claim.status).toBe('CLASSIFIED');
  expect(claim.autoClassified).toBe(true);
  // Aucune donnée du modèle dans la réponse faite au client (étape 7c).
  expect(claim.confidenceScore).toBeUndefined();
  expect(claim.aiPrediction).toBeUndefined();

  const clientCtx = await browser.newContext();
  const clientPage = await clientCtx.newPage();
  await loginUi(clientPage, client.email, client.password);
  await clientPage.goto(`/reclamations/${claim.id}`);
  await expect(clientPage.getByText('Classée automatiquement').first()).toBeVisible();
  await expect(clientPage.getByRole('meter')).toHaveCount(0);
  await expect(clientPage.getByText('Proposition de l’IA')).toHaveCount(0);

  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  await loginUi(adminPage, admin.email, admin.password);
  await adminPage.goto(`/reclamations/${claim.id}`);
  await expect(adminPage.getByRole('heading', { name: 'Classification' })).toBeVisible();
  await expect(adminPage.getByText('Proposition de l’IA')).toBeVisible();
  await expect(adminPage.getByRole('meter', { name: 'Confiance de l’IA' })).toBeVisible();
  await adminPage.getByRole('button', { name: 'Confirmer', exact: true }).click();
  await expect(adminPage.getByText(/Confirmée par/)).toBeVisible();

  const detail = await apiOk('GET', `/api/claims/${claim.id}`, admin.token);
  expect(detail.aiPrediction.decision).toBe('CONFIRMED');
  await Promise.all([clientCtx.close(), adminCtx.close()]);
});

test('confiance faible : la réclamation reste à classer à la main', async ({ page }) => {
  const admin = await adminAccount();
  const client = await createClient('E2E Client IA faible');
  const claim = await apiOk('POST', '/api/claims', client.token, { title: `${TEXTS.vague.title} (${RUN_ID})`, description: TEXTS.vague.description });
  expect(claim.status).toBe('NEW');
  const detail = await apiOk('GET', `/api/claims/${claim.id}`, admin.token);
  expect(detail.aiPrediction.outcome).toBe('LOW_CONFIDENCE');

  await loginUi(page, admin.email, admin.password);
  await page.goto(`/reclamations/${claim.id}`);
  await expect(page.getByText('Classer la réclamation')).toBeVisible();
});
