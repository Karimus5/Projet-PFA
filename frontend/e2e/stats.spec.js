// Page Statistiques (BF24-BF26) : indicateurs, charge des agents, export CSV, resynchronisation.
import { test, expect } from '@playwright/test';
import { adminAccount, loginUi } from './support/platform.js';

test('l’admin consulte les statistiques, exporte le CSV et resynchronise', async ({ page }) => {
  const admin = await adminAccount();
  await loginUi(page, admin.email, admin.password);
  await page.getByRole('link', { name: 'Statistiques' }).first().click();
  await expect(page).toHaveURL(/\/admin\/statistiques/);
  await expect(page.getByRole('heading', { name: 'Statistiques', level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Charge des agents' })).toBeVisible();

  // Changement de période : l'adresse suit le filtre.
  await page.getByRole('group', { name: 'Choisir la période' }).getByRole('button', { name: /7/ }).click();
  await expect(page).toHaveURL(/periode=7j/);

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Exporter les statistiques (CSV)' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);

  await page.getByRole('button', { name: 'Resynchroniser', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Resynchroniser' }).click();
  await expect(page.getByText(/réclamations? lues?/i).first()).toBeVisible();
});
