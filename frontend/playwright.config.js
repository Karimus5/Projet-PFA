// Tests de bout en bout (étape 10) : Playwright + Chromium, contre la plateforme de DÉMONSTRATION
// déjà lancée (scripts/start-all.ps1 -Demo). Aucun serveur n'est démarré par Playwright : le
// frontend (5173) et la gateway (8080) doivent répondre. Lancement : npm run test:e2e
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.js',
  // Les tests créent leurs propres comptes : ils peuvent tourner en parallèle, mais on reste modeste
  // (services lancés par Maven sur une machine de développement).
  workers: 2,
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }], ['json', { outputFile: 'test-results/e2e-results.json' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    locale: 'fr-FR',
    timezoneId: 'Africa/Casablanca',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
