// Réclamation de bout en bout par l'interface : client → admin → agent → client (BF6-BF15).
import { test, expect } from '@playwright/test';
import { RUN_ID, TEXTS, adminAccount, createAgent, createClient, loginUi } from './support/platform.js';

test('création, affectation, prise en charge, réponse, résolution et clôture', async ({ browser }) => {
  const admin = await adminAccount();
  const client = await createClient('E2E Client Parcours');
  const agent = await createAgent(admin.token, `E2E Agent Parcours ${RUN_ID}`);
  const title = `${TEXTS.billing.title} (${RUN_ID})`;

  // 1. Le client dépose la réclamation.
  const clientCtx = await browser.newContext();
  const clientPage = await clientCtx.newPage();
  await loginUi(clientPage, client.email, client.password);
  await clientPage.goto('/reclamations/nouvelle');
  await clientPage.getByLabel('Titre').fill(title);
  await clientPage.getByLabel('Description').fill(TEXTS.billing.description);
  await clientPage.getByRole('button', { name: 'Soumettre la réclamation' }).click();
  await clientPage.waitForURL(/\/reclamations\/\d+$/);
  const claimUrl = new URL(clientPage.url()).pathname;
  await expect(clientPage.getByRole('heading', { name: title })).toBeVisible();

  // 2. L'admin classe si besoin (IA absente ou peu sûre), puis affecte à l'agent.
  const adminCtx = await browser.newContext();
  const adminPage = await adminCtx.newPage();
  await loginUi(adminPage, admin.email, admin.password);
  await adminPage.goto(claimUrl);
  await expect(adminPage.getByRole('heading', { name: title })).toBeVisible();
  const classify = adminPage.getByRole('button', { name: 'Classer', exact: true });
  if (await classify.isVisible()) {
    await adminPage.getByLabel('Catégorie').selectOption({ label: 'Facturation' });
    await classify.click();
    await expect(adminPage.getByText('Affecter à un agent')).toBeVisible();
  }
  await adminPage.locator('#affectation-service').selectOption({ label: 'Facturation' });
  await adminPage.locator('#affectation-agent').selectOption({ label: agent.name });
  await adminPage.getByRole('button', { name: 'Affecter', exact: true }).click();
  await expect(adminPage.getByText('Affectée').first()).toBeVisible();

  // 3. L'agent prend en charge, répond publiquement et résout.
  const agentCtx = await browser.newContext();
  const agentPage = await agentCtx.newPage();
  await loginUi(agentPage, agent.email, agent.password);
  await agentPage.goto(claimUrl);
  await agentPage.getByRole('button', { name: 'Prendre en charge' }).click();
  await expect(agentPage.getByText('Statut passé à « En cours ».')).toBeVisible();
  const answer = `Remboursement lancé, réf. ${RUN_ID}.`;
  await agentPage.getByLabel('Nouveau commentaire').fill(answer);
  await agentPage.getByRole('button', { name: 'Envoyer le commentaire' }).click();
  await expect(agentPage.getByRole('list', { name: 'Liste des commentaires' })).toContainText(answer);
  await agentPage.getByRole('button', { name: 'Marquer comme résolue' }).click();
  await expect(agentPage.getByText('Statut passé à « Résolue ».')).toBeVisible();

  // 4. Le client voit la réponse et clôture.
  await clientPage.reload();
  await expect(clientPage.getByRole('list', { name: 'Liste des commentaires' })).toContainText(answer);
  await clientPage.getByRole('button', { name: 'Clôturer' }).click();
  await expect(clientPage.getByText('Statut passé à « Clôturée ».')).toBeVisible();
  await expect(clientPage.getByText('Réclamation clôturée. Merci pour votre retour.')).toBeVisible();

  await Promise.all([clientCtx.close(), adminCtx.close(), agentCtx.close()]);
});
