import type { AlertItem, AlertsResponse, NotificationsResponse } from '@invertir/shared';
import type { NotificationsApi } from './notifications-store';

export { makeNotification } from '@/lib/realtime/test-utils';

/** Alerta de prueba: precio de AAPL por encima de 200, activa y armada. */
export function makeAlert(id: number, overrides: Partial<AlertItem> = {}): AlertItem {
  return {
    id,
    instrument: {
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
    },
    condition: { kind: 'price', direction: 'above', threshold: '200' },
    status: 'active',
    armed: true,
    note: null,
    lastValue: 190.5,
    lastEvaluatedAt: '2026-12-02T15:00:00.000Z',
    triggeredAt: null,
    triggeredValue: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

/** Respuesta de `GET /alerts` con esas alertas. */
export function makeAlertsResponse(
  items: AlertItem[] = [],
  overrides: Partial<AlertsResponse> = {},
): AlertsResponse {
  return { items, max: 50, quoteIntervalSeconds: 900, marketDataKind: 'real', ...overrides };
}

/** Respuesta de `GET /notifications`. */
export function makeNotificationsResponse(
  items: NotificationsResponse['items'] = [],
  overrides: Partial<NotificationsResponse> = {},
): NotificationsResponse {
  return {
    items,
    unreadCount: items.filter((item) => item.readAt === null).length,
    nextCursor: null,
    ...overrides,
  };
}

/** API de avisos simulada: cada método es un `vi.fn` configurable desde el test. */
export function makeNotificationsApi(overrides: Partial<NotificationsApi> = {}): NotificationsApi {
  return {
    list: async () => makeNotificationsResponse(),
    markRead: async () => ({ unreadCount: 0 }),
    ...overrides,
  };
}
