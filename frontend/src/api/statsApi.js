import { apiRequest } from './client';

/**
 * Endpoints du stats-service (via la gateway, ADMIN seulement : /api/stats/** → ADMIN), alignés sur
 * stats-service/.../web/dto/Dtos.java. Aucun autre endpoint n'existe : ne pas en inventer.
 * from / to : AAAA-MM-JJ, jours inclus, appliqués à la date de CRÉATION des réclamations.
 */
function query(params) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value != null && value !== '') search.set(key, value);
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}

export const statsApi = {
  /** { from, to, total, open, resolved, closed, rejected, averageTakeChargeHours, takeChargeSample,
   *  averageResolutionHours, resolutionSample, resolutionRate } (délais en heures ou null). */
  overview: ({ from, to } = {}) => apiRequest(`/api/stats/overview${query({ from, to })}`),
  /** { from, to, byStatus: [{status, count}], byCategory: [{id, name, count}], byService: [...] } */
  breakdown: ({ from, to } = {}) => apiRequest(`/api/stats/breakdown${query({ from, to })}`),
  /** { from, to, granularity, points: [{start, created, resolved}] } ; granularity day | week. */
  timeline: ({ from, to, granularity } = {}) => apiRequest(`/api/stats/timeline${query({ from, to, granularity })}`),
  /** { from, to, agents: [{agentId, agentName, assigned, byStatus, openNow, averageResolutionHours, resolutionSample}] } */
  agents: ({ from, to } = {}) => apiRequest(`/api/stats/agents${query({ from, to })}`),
  /** BF26 : CSV (Blob). Jeton dans l'en-tête Authorization, jamais dans l'URL. */
  exportCsv: ({ from, to } = {}) => apiRequest(`/api/stats/export.csv${query({ from, to })}`, { responseType: 'blob' }),
  /** { claims, created, updated, unchanged, pages, durationMs } ; 409 si une autre est en cours, 502 si claim-service échoue. */
  resync: () => apiRequest('/api/stats/admin/resync', { method: 'POST' }),
};
