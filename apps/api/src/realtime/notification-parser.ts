import { isValidSymbol, type AlertNotificationData, type NotificationItem } from '@invertir/shared';

import { toAlertCondition } from '../alerts/alert-condition';

const isDateText = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** La instantánea del disparo (`data` de un aviso), o `null` si no tiene la forma esperada. */
function parseNotificationData(value: unknown): AlertNotificationData | null {
  if (!isRecord(value)) return null;
  const condition = toAlertCondition(value['condition']);
  if (condition === null) return null;
  const { symbol, name, currency, price, quotedAt } = value;
  const metric = value['value'];
  const reference = value['reference'] ?? null;
  if (!isValidSymbol(symbol)) return null;
  if (typeof name !== 'string' || name === '') return null;
  if (typeof currency !== 'string' || currency === '') return null;
  if (!isFiniteNumber(metric) || !isFiniteNumber(price)) return null;
  if (reference !== null && !isFiniteNumber(reference)) return null;
  if (!isDateText(quotedAt)) return null;
  return { condition, symbol, name, currency, value: metric, reference, price, quotedAt };
}

/**
 * Valida la forma de un `NotificationItem` recibido de Redis y devuelve una copia limpia (solo los
 * campos del contrato), o `null` si no es válido. `readAt` ausente cuenta como `null` (un aviso
 * recién disparado no está leído).
 */
export function parseNotification(value: unknown): NotificationItem | null {
  if (!isRecord(value)) return null;
  const { id, alertId, simulated, createdAt } = value;
  const readAt = value['readAt'] ?? null;

  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (alertId !== null && (typeof alertId !== 'number' || !Number.isSafeInteger(alertId))) {
    return null;
  }
  if (typeof simulated !== 'boolean') return null;
  if (!isDateText(createdAt)) return null;
  if (readAt !== null && !isDateText(readAt)) return null;
  const data = parseNotificationData(value['data']);
  if (data === null) return null;

  return { id, alertId: alertId as number | null, data, simulated, createdAt, readAt };
}

/** Interpreta el JSON de un mensaje de Redis como un `NotificationItem`; `null` si no es válido. */
export function parseNotificationJson(text: string): NotificationItem | null {
  try {
    return parseNotification(JSON.parse(text));
  } catch {
    return null;
  }
}
