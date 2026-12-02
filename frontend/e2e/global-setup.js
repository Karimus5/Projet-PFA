// Vérifications avant les tests de bout en bout : mode démonstration, gateway, frontend, admin.
import { API_URL, adminAccount, aiAvailable, assertDemoMode } from './support/platform.js';

export default async function globalSetup(config) {
  assertDemoMode();
  const baseURL = config.projects[0].use.baseURL;
  for (const [name, url] of [['gateway', `${API_URL}/actuator/health`], ['frontend', baseURL]]) {
    const res = await fetch(url).catch(() => null);
    if (!res?.ok) throw new Error(`${name} injoignable (${url}) : lancer scripts\start-all.ps1 -Demo`);
  }
  await adminAccount(); // échoue clairement si l'admin du .env ne peut pas se connecter
  if (!(await aiAvailable())) console.warn('Service IA arrêté : les tests du classement automatique seront ignorés.');
}
