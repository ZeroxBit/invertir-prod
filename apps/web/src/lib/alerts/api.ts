import type {
  AlertItem,
  AlertPreview,
  AlertsResponse,
  CreateAlertPayload,
  MarkReadPayload,
  NotificationsQuery,
  NotificationsResponse,
  UpdateAlertPayload,
} from '@invertir/shared';
import { fetchJson, type ApiRequestOptions } from '@/lib/api';

/**
 * Llamadas a la API de alertas y avisos (Fase 5). Los errores 400 y 409 llevan en el cuerpo un
 * `message` en español listo para mostrar (`ApiError.message`).
 */

/** `GET /alerts?symbol=`: las alertas (todas, o solo las de un símbolo), con el máximo y el intervalo de comprobación. */
export function getAlerts(
  symbol?: string,
  options: ApiRequestOptions = {},
): Promise<AlertsResponse> {
  return fetchJson<AlertsResponse>('/alerts', { ...options, query: { symbol } });
}

/**
 * `POST /alerts/preview`: valor actual de lo que vigila una condición y si ya se cumple (en cuyo
 * caso la alerta quedaría "en espera"). No guarda nada.
 */
export function previewAlert(
  payload: CreateAlertPayload,
  options: ApiRequestOptions = {},
): Promise<AlertPreview> {
  return fetchJson<AlertPreview>('/alerts/preview', {
    ...options,
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** `POST /alerts` (201): crea una alerta. Responde 400 si algo no vale y 409 al llegar al máximo. */
export function createAlert(
  payload: CreateAlertPayload,
  options: ApiRequestOptions = {},
): Promise<AlertItem> {
  return fetchJson<AlertItem>('/alerts', {
    ...options,
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** `PATCH /alerts/:id`: pausa, reactiva o cambia la condición o la nota de una alerta. */
export function updateAlert(
  id: number,
  payload: UpdateAlertPayload,
  options: ApiRequestOptions = {},
): Promise<AlertItem> {
  return fetchJson<AlertItem>(`/alerts/${id}`, {
    ...options,
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

/** `DELETE /alerts/:id` (204, sin cuerpo). */
export function deleteAlert(id: number, options: ApiRequestOptions = {}): Promise<void> {
  return fetchJson<void>(`/alerts/${id}`, { ...options, method: 'DELETE' });
}

/** `GET /notifications?unread=&cursor=&limit=`: avisos de alertas disparadas, del más reciente al más antiguo. */
export function getNotifications(
  query: NotificationsQuery = {},
  options: ApiRequestOptions = {},
): Promise<NotificationsResponse> {
  const { unread, cursor, limit } = query;
  return fetchJson<NotificationsResponse>('/notifications', {
    ...options,
    query: { unread, cursor, limit },
  });
}

/** `POST /notifications/read`: marca como leídos los avisos indicados (o todos, sin `ids`). */
export function markNotificationsRead(
  payload: MarkReadPayload = {},
  options: ApiRequestOptions = {},
): Promise<{ unreadCount: number }> {
  return fetchJson<{ unreadCount: number }>('/notifications/read', {
    ...options,
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
