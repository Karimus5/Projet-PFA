import { apiRequest } from './client';

/**
 * Endpoints du notification-service, via la gateway (NotificationController, web/dto/Dtos.java).
 * Tous les rôles ; chacun ne voit et ne modifie que SES notifications (celle d'un autre → 404).
 *
 * Notification : { id, type, message, claimId, claimStatus, read, createdAt, readAt }
 *   type ∈ CLAIM_CREATED, CLAIM_CLASSIFIED, CLAIM_ASSIGNED, CLAIM_IN_PROGRESS, CLAIM_RESOLVED,
 *          CLAIM_CLOSED, CLAIM_REOPENED, CLAIM_REJECTED, NEW_COMMENT
 * PageResponse : { content, page, size, totalElements, totalPages } (plus récentes d'abord)
 */
export const notificationsApi = {
  /** read : undefined = toutes, false = non lues, true = lues. size entre 1 et 50 (400 sinon). */
  list: ({ read, page = 0, size = 10 } = {}) => {
    const params = new URLSearchParams({ page: String(page), size: String(size) });
    if (read !== undefined) params.set('read', String(read));
    return apiRequest(`/api/notifications?${params}`);
  },

  /** → { count } */
  unreadCount: () => apiRequest('/api/notifications/unread-count'),

  /** → la notification (read: true, readAt) ; idempotent. */
  markRead: (id) => apiRequest(`/api/notifications/${id}/read`, { method: 'PATCH' }),

  /** → { updated } : nombre de notifications passées de non lue à lue. */
  markAllRead: () => apiRequest('/api/notifications/read-all', { method: 'PATCH' }),
};
