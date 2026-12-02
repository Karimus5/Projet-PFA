// Mise à jour en direct (étape R) : deux contextes de navigateur, SSE par la gateway.
import { test, expect } from '@playwright/test';
import { RUN_ID, adminAccount, createAgent, createAssignedClaim, createClient, loginUi } from './support/platform.js';

test('le client voit la réponse et le changement de statut de l’agent sans recharger', async ({ browser }) => {
  const admin = await adminAccount();
  const client = await createClient('E2E Client Direct');
  const agent = await createAgent(admin.token, `E2E Agent Direct ${RUN_ID}`);
  const claim = await createAssignedClaim(client, admin.token, agent);

  const clientCtx = await browser.newContext();
  const clientPage = await clientCtx.newPage();
  await loginUi(clientPage, client.email, client.password);
  await clientPage.goto(`/reclamations/${claim.id}`);
  await expect(clientPage.getByText('En direct')).toBeVisible();

  const agentCtx = await browser.newContext();
  const agentPage = await agentCtx.newPage();
  await loginUi(agentPage, agent.email, agent.password);
  await agentPage.goto(`/reclamations/${claim.id}`);
  await agentPage.getByRole('button', { name: 'Prendre en charge' }).click();
  const message = `Nous traitons votre demande (${RUN_ID}).`;
  await agentPage.getByLabel('Nouveau commentaire').fill(message);
  await agentPage.getByRole('button', { name: 'Envoyer le commentaire' }).click();

  // Côté client : aucun rechargement, la page se met à jour d'elle-même.
  await expect(clientPage.getByRole('list', { name: 'Liste des commentaires' })).toContainText(message, { timeout: 10_000 });
  await expect(clientPage.getByText('En cours').first()).toBeVisible();

  // Un commentaire INTERNE n'apparaît jamais chez le client.
  const internal = `Note interne ${RUN_ID}`;
  await agentPage.getByLabel('Nouveau commentaire').fill(internal);
  await agentPage.getByText('Commentaire interne (invisible pour le client)').click();
  await agentPage.getByRole('button', { name: 'Envoyer le commentaire' }).click();
  await expect(agentPage.getByRole('list', { name: 'Liste des commentaires' })).toContainText(internal);
  await clientPage.waitForTimeout(2000);
  await expect(clientPage.getByText(internal)).toHaveCount(0);

  await Promise.all([clientCtx.close(), agentCtx.close()]);
});
