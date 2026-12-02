// Outils partagés des tests de bout en bout (Playwright, étape 10).
//
// Les tests tournent contre la plateforme de DÉMONSTRATION lancée (scripts/start-all.ps1 -Demo) :
// ils refusent de démarrer si .run/platform.json n'indique pas le mode « demo » (garde-fou décidé
// avec l'utilisateur ; E2E_ALLOW_WORK_DB=1 pour passer outre).
// Chaque exécution crée ses PROPRES comptes (e-mails uniques @e2e-reclamations.ma, mots de passe
// aléatoires jamais écrits) : aucun test ne dépend des données du seed ni d'un test précédent.
// Les identifiants de l'admin sont lus dans le .env de la racine et ne sont jamais affichés.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
export const API_URL = process.env.E2E_API_URL ?? 'http://localhost:8080';
export const RUN_ID = `${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;

// Textes vérifiés avec le modèle v1.0.0 (confiance ≥ 0,9 pour Facturation ; < 0,57 pour le manuel).
export const TEXTS = {
  billing: {
    title: 'Double prélèvement sur ma facture',
    description: "J'ai été débité deux fois du montant de ma facture mensuelle sur mon compte bancaire. Merci de rembourser le second prélèvement.",
  },
  vague: {
    title: 'Message envoyé par erreur',
    description: "Bonjour, ce message a été envoyé par erreur, vous pouvez l'ignorer.",
  },
};

export function readDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) throw new Error('.env introuvable à la racine du dépôt');
  const cfg = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) cfg[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
  return cfg;
}

export function assertDemoMode() {
  if (process.env.E2E_ALLOW_WORK_DB === '1') return;
  const file = path.join(ROOT, '.run', 'platform.json');
  let mode = null;
  try {
    mode = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')).mode;
  } catch {
    // absent ou illisible
  }
  if (mode !== 'demo') {
    throw new Error(
      'Plateforme non lancée en mode démonstration : scripts\\start-all.ps1 -Demo (ou E2E_ALLOW_WORK_DB=1, déconseillé).',
    );
  }
}

export const newPassword = () => crypto.randomBytes(15).toString('base64url');
let counter = 0;
export const uniqueEmail = (prefix) => `${prefix}.${RUN_ID}.${++counter}@e2e-reclamations.ma`;

/** Appel JSON à la gateway → { status, body }. */
export async function api(method, url, token, body) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API_URL}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, body: json };
}

export async function apiOk(method, url, token, body) {
  const r = await api(method, url, token, body);
  if (r.status < 200 || r.status >= 300) throw new Error(`${method} ${url} → HTTP ${r.status} ${r.body?.message ?? ''}`);
  return r.body;
}

export async function login(email, password) {
  return (await apiOk('POST', '/api/auth/login', null, { email, password })).accessToken;
}

export async function adminAccount() {
  const cfg = readDotEnv();
  return { email: cfg.ADMIN_EMAIL, password: cfg.ADMIN_PASSWORD, token: await login(cfg.ADMIN_EMAIL, cfg.ADMIN_PASSWORD) };
}

export async function createClient(name) {
  const email = uniqueEmail('client');
  const password = newPassword();
  const user = await apiOk('POST', '/api/auth/register', null, { name, email, password });
  return { ...user, email, password, name, token: await login(email, password) };
}

/** Agent créé par l'admin et rattaché au service (par nom). */
export async function createAgent(adminToken, name, serviceName = 'Facturation') {
  const email = uniqueEmail('agent');
  const password = newPassword();
  const user = await apiOk('POST', '/api/auth/admin/users', adminToken, { name, email, password, role: 'AGENT' });
  const service = (await apiOk('GET', '/api/claims/services', adminToken)).find((s) => s.name === serviceName);
  await apiOk('POST', `/api/claims/admin/services/${service.id}/agents`, adminToken, { agentId: user.id, agentName: name });
  return { ...user, email, password, name, service, token: await login(email, password) };
}

export async function serviceByName(token, name) {
  return (await apiOk('GET', '/api/claims/services', token)).find((s) => s.name === name);
}

export async function categoryByName(token, name) {
  return (await apiOk('GET', '/api/claims/categories', token)).find((c) => c.name === name);
}

/** Réclamation créée par l'API, classée (à la main si l'IA n'a pas classé) et affectée à l'agent. */
export async function createAssignedClaim(client, adminToken, agent, text = TEXTS.billing) {
  const claim = await apiOk('POST', '/api/claims', client.token, { title: `${text.title} (${RUN_ID})`, description: text.description });
  if (claim.status === 'NEW') {
    const category = await categoryByName(adminToken, agent.service.name);
    await apiOk('PUT', `/api/claims/${claim.id}/classification`, adminToken, { categoryId: category.id });
  }
  await apiOk('PUT', `/api/claims/${claim.id}/assignment`, adminToken, { serviceId: agent.service.id, agentId: agent.id });
  return claim;
}

export async function aiAvailable() {
  try {
    const res = await fetch('http://127.0.0.1:8000/health');
    return res.ok;
  } catch {
    return false;
  }
}

/** Attend qu'une condition asynchrone soit vraie (événements RabbitMQ, etc.). */
export async function waitUntil(check, { timeout = 15000, interval = 300, message = 'condition' } = {}) {
  const deadline = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Délai dépassé : ${message}`);
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

/** Connexion par l'interface (page /connexion). */
export async function loginUi(page, email, password) {
  await page.goto('/connexion');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Mot de passe', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/connexion'));
}
