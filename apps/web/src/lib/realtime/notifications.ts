import type { NotificationItem } from '@invertir/shared';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/**
 * Comprueba de forma laxa que un valor recibido por el WebSocket tenga la forma de un
 * `NotificationItem`: lo que la interfaz necesita para pintar el aviso y deduplicarlo por `id`.
 */
export function isNotificationItem(value: unknown): value is NotificationItem {
  if (!isObject(value)) return false;
  const { id, alertId, data, simulated, createdAt, readAt } = value;
  if (typeof id !== 'number' || !Number.isInteger(id)) return false;
  if (alertId !== null && typeof alertId !== 'number') return false;
  if (typeof simulated !== 'boolean' || typeof createdAt !== 'string') return false;
  if (readAt !== null && typeof readAt !== 'string') return false;
  if (!isObject(data)) return false;
  return (
    isObject(data.condition) &&
    typeof data.condition.kind === 'string' &&
    typeof data.symbol === 'string' &&
    typeof data.name === 'string' &&
    typeof data.currency === 'string' &&
    typeof data.value === 'number' &&
    typeof data.price === 'number' &&
    typeof data.quotedAt === 'string'
  );
}
