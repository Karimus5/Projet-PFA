// Inscription, déconnexion, mauvais mot de passe, connexion (BF1-BF3).
import { test, expect } from '@playwright/test';
import { loginUi, newPassword, uniqueEmail } from './support/platform.js';

test('inscription d’un client, déconnexion puis connexion', async ({ page }) => {
  const name = 'E2E Inscription';
  const email = uniqueEmail('inscription');
  const password = newPassword();

  await page.goto('/inscription');
  await page.getByLabel('Nom complet').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(password);
  await page.getByLabel('Confirmer le mot de passe').fill(password);
  await page.getByRole('button', { name: "S'inscrire" }).click();

  // Connecté directement après l'inscription : tableau de bord + menu du compte à son nom.
  await expect(page).toHaveURL(/\/$/);
  const accountMenu = page.getByRole('button', { name: /menu du compte/ });
  await expect(accountMenu).toContainText(name);

  await accountMenu.click();
  await page.getByText('Déconnexion', { exact: true }).click();
  await expect(page).toHaveURL(/\/connexion/);

  // Mauvais mot de passe : message d'erreur, on reste sur la page de connexion.
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(`${password}x`);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('alert').first()).toBeVisible();
  await expect(page).toHaveURL(/\/connexion/);

  await loginUi(page, email, password);
  await expect(page.getByRole('button', { name: /menu du compte/ })).toContainText(name);
  // Un client n'a pas d'entrée d'administration dans le menu.
  await expect(page.getByRole('link', { name: 'Statistiques' })).toHaveCount(0);
});

test('une page protégée renvoie vers la connexion sans jeton', async ({ page }) => {
  await page.goto('/reclamations');
  await expect(page).toHaveURL(/\/connexion/);
});
