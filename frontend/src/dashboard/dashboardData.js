import { authApi } from '../api/authApi';
import { claimsApi } from '../api/claimsApi';
import { STATUSES } from '../claims/claimRules';

/*
 * Données des tableaux de bord, lues UNIQUEMENT avec les endpoints existants (aucun endpoint dédié) :
 * - un compte = `totalElements` d'une liste filtrée demandée avec size=1 ;
 * - les listes du claim-service sont triées par date de CRÉATION décroissante, 100 éléments au plus
 *   par page (ClaimController.MAX_PAGE_SIZE).
 * Limites signalées dans l'interface et le README :
 * - pas de filtre « affectées à moi » côté API : on lit au plus 100 réclamations ASSIGNED et
 *   100 IN_PROGRESS, puis on filtre sur assignedAgent.id (exact tant que chaque liste ≤ 100) ;
 * - « dernière activité » = mises à jour les plus récentes parmi les 100 réclamations les plus récentes.
 */
export const MAX_PAGE = 100;

const total = (params) => claimsApi.list({ ...params, page: 0, size: 1 }).then((page) => page.totalElements);

/** { NEW: n, CLASSIFIED: n, … } pour les réclamations visibles par l'appelant. */
export async function statusCounts() {
  const values = await Promise.all(STATUSES.map((status) => total({ status })));
  return Object.fromEntries(STATUSES.map((status, i) => [status, values[i]]));
}

/** Nombre de classements IA à confirmer (agents et admins seulement : 403 pour un client). */
export const toConfirmCount = () => total({ toConfirm: true });

const byUpdatedDesc = (a, b) => new Date(b.updatedAt) - new Date(a.updatedAt);

/** Les `limit` réclamations mises à jour le plus récemment, parmi les 100 plus récentes. */
export async function recentActivity(limit = 5) {
  const page = await claimsApi.list({ page: 0, size: MAX_PAGE });
  return {
    claims: [...page.content].sort(byUpdatedDesc).slice(0, limit),
    partial: page.totalElements > page.content.length,
  };
}

/**
 * Réclamations ouvertes affectées à l'agent `agentId` (ASSIGNED et IN_PROGRESS).
 * `capped` : une des listes dépasse 100 éléments → le compte est un minimum (« au moins N »).
 */
export async function ownOpenClaims(agentId) {
  const pages = await Promise.all(
    ['ASSIGNED', 'IN_PROGRESS'].map((status) => claimsApi.list({ status, page: 0, size: MAX_PAGE })),
  );
  const mine = pages.flatMap((page) => page.content).filter((claim) => claim.assignedAgent?.id === agentId);
  return {
    claims: mine.sort(byUpdatedDesc),
    capped: pages.some((page) => page.totalElements > page.content.length),
  };
}

/** Comptes des utilisateurs par rôle (ADMIN). */
export async function userCounts() {
  const users = await authApi.listUsers();
  const byRole = { CLIENT: 0, AGENT: 0, ADMIN: 0 };
  users.forEach((u) => {
    if (u.role in byRole) byRole[u.role] += 1;
  });
  return { total: users.length, active: users.filter((u) => u.active).length, byRole };
}

export const aiStats = () => claimsApi.aiStats();
