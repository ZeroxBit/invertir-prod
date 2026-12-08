import { describe, expect, it } from 'vitest';

import {
  ALERTABLE_TYPES,
  ALERT_DIRECTIONS,
  ALERT_KINDS,
  ALERT_RSI_PERIOD,
  ALERT_SMA_PERIODS,
  ALERT_STATUSES,
  MAX_ALERTS,
  MAX_ALERT_NOTE,
  NOTIFICATIONS_DEFAULT_LIMIT,
  NOTIFICATIONS_MAX_LIMIT,
  describeAlertCondition,
  isAlertable,
  type AlertCondition,
  type AlertItem,
  type AlertNotificationData,
  type NotificationItem,
  type NotificationsResponse,
} from './alerts';
import { INSTRUMENT_TYPES } from './market';

describe('constantes de alertas', () => {
  it('define las condiciones, las direcciones y los estados', () => {
    expect(ALERT_KINDS).toEqual(['price', 'change_percent', 'rsi', 'sma']);
    expect(ALERT_DIRECTIONS).toEqual(['above', 'below']);
    expect(ALERT_STATUSES).toEqual(['active', 'paused', 'triggered']);
  });

  it('define los periodos de la media móvil y del RSI', () => {
    expect(ALERT_SMA_PERIODS).toEqual([20, 50, 100, 200]);
    expect(ALERT_RSI_PERIOD).toBe(14);
  });

  it('los límites son los del plan', () => {
    expect(MAX_ALERTS).toBe(50);
    expect(MAX_ALERT_NOTE).toBe(200);
    expect(NOTIFICATIONS_DEFAULT_LIMIT).toBeLessThanOrEqual(NOTIFICATIONS_MAX_LIMIT);
  });
});

describe('isAlertable', () => {
  it('se puede alertar sobre acciones, ETF, divisas y cripto', () => {
    expect(ALERTABLE_TYPES).toEqual(['stock', 'etf', 'forex', 'crypto']);
    const accepted = INSTRUMENT_TYPES.filter((type) => isAlertable(type));
    expect(accepted).toEqual(['stock', 'etf', 'forex', 'crypto']);
  });

  it.each(['index', 'commodity', 'bond'] as const)('rechaza %s', (type) => {
    expect(isAlertable(type)).toBe(false);
  });
});

describe('describeAlertCondition', () => {
  it('precio por encima o por debajo, con la divisa', () => {
    expect(
      describeAlertCondition({ kind: 'price', direction: 'above', threshold: '200' }, 'USD'),
    ).toBe('Precio por encima de 200 USD');
    expect(
      describeAlertCondition({ kind: 'price', direction: 'below', threshold: '1.0850' }, 'USD'),
    ).toBe('Precio por debajo de 1.085 USD');
  });

  it('el precio en peniques lleva GBX', () => {
    expect(
      describeAlertCondition({ kind: 'price', direction: 'above', threshold: '50000' }, 'GBX'),
    ).toBe('Precio por encima de 50,000 GBX');
  });

  it('quita los ceros de más y agrupa los millares', () => {
    expect(
      describeAlertCondition(
        { kind: 'price', direction: 'above', threshold: '1200.50000000' },
        'USD',
      ),
    ).toBe('Precio por encima de 1,200.5 USD');
    expect(
      describeAlertCondition({ kind: 'price', direction: 'above', threshold: '60000.00' }, 'USD'),
    ).toBe('Precio por encima de 60,000 USD');
    expect(
      describeAlertCondition({ kind: 'price', direction: 'below', threshold: '0.50' }, 'USD'),
    ).toBe('Precio por debajo de 0.5 USD');
  });

  it('sin divisa no deja un espacio de sobra', () => {
    expect(
      describeAlertCondition({ kind: 'price', direction: 'above', threshold: '10' }, ' '),
    ).toBe('Precio por encima de 10');
  });

  it('cambio % del día: sube o baja más de un N %, sin signo', () => {
    expect(
      describeAlertCondition({ kind: 'change_percent', direction: 'above', threshold: '5' }, 'USD'),
    ).toBe('Sube más de un 5 % en el día');
    expect(
      describeAlertCondition(
        { kind: 'change_percent', direction: 'below', threshold: '-3' },
        'USD',
      ),
    ).toBe('Baja más de un 3 % en el día');
    expect(
      describeAlertCondition(
        { kind: 'change_percent', direction: 'below', threshold: '-2.50' },
        'USD',
      ),
    ).toBe('Baja más de un 2.5 % en el día');
  });

  it('RSI diario con su periodo', () => {
    expect(
      describeAlertCondition({ kind: 'rsi', direction: 'below', threshold: '30' }, 'USD'),
    ).toBe('RSI (14) diario por debajo de 30');
    expect(
      describeAlertCondition({ kind: 'rsi', direction: 'above', threshold: '70.0' }, 'USD'),
    ).toBe('RSI (14) diario por encima de 70');
  });

  it('precio frente a su media móvil', () => {
    expect(describeAlertCondition({ kind: 'sma', direction: 'above', period: 200 }, 'USD')).toBe(
      'Precio por encima de su media de 200 sesiones',
    );
    expect(describeAlertCondition({ kind: 'sma', direction: 'below', period: 20 }, 'USD')).toBe(
      'Precio por debajo de su media de 20 sesiones',
    );
  });

  it('cada periodo de la media móvil tiene su frase', () => {
    for (const period of ALERT_SMA_PERIODS) {
      expect(describeAlertCondition({ kind: 'sma', direction: 'above', period }, 'USD')).toContain(
        `${period} sesiones`,
      );
    }
  });

  it('un umbral que no es un número se muestra tal cual, sin romper', () => {
    expect(
      describeAlertCondition({ kind: 'price', direction: 'above', threshold: 'abc' }, 'USD'),
    ).toBe('Precio por encima de abc USD');
  });

  it('todas las condiciones tienen frase distinta', () => {
    const conditions: AlertCondition[] = [
      { kind: 'price', direction: 'above', threshold: '10' },
      { kind: 'price', direction: 'below', threshold: '10' },
      { kind: 'change_percent', direction: 'above', threshold: '10' },
      { kind: 'change_percent', direction: 'below', threshold: '-10' },
      { kind: 'rsi', direction: 'above', threshold: '10' },
      { kind: 'rsi', direction: 'below', threshold: '10' },
      { kind: 'sma', direction: 'above', period: 50 },
      { kind: 'sma', direction: 'below', period: 50 },
    ];
    const phrases = conditions.map((condition) => describeAlertCondition(condition, 'USD'));
    expect(new Set(phrases).size).toBe(conditions.length);
  });
});

describe('contratos de alertas', () => {
  const instrument = {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
  } as const;

  it('una alerta y su aviso viajan como JSON', () => {
    const condition: AlertCondition = { kind: 'price', direction: 'above', threshold: '400' };
    const alert: AlertItem = {
      id: 1,
      instrument,
      condition,
      status: 'active',
      armed: false,
      note: null,
      lastValue: 412.5,
      lastEvaluatedAt: '2026-12-07T20:00:00Z',
      triggeredAt: null,
      triggeredValue: null,
      createdAt: '2026-12-07T19:00:00Z',
    };
    const data: AlertNotificationData = {
      condition,
      symbol: 'AAPL',
      name: 'Apple Inc.',
      currency: 'USD',
      value: 401.2,
      reference: 400,
      price: 401.2,
      quotedAt: '2026-12-08T15:00:00Z',
    };
    const notification: NotificationItem = {
      id: 7,
      alertId: 1,
      data,
      simulated: true,
      createdAt: '2026-12-08T15:00:01Z',
      readAt: null,
    };
    const response: NotificationsResponse = {
      items: [notification],
      unreadCount: 1,
      nextCursor: null,
    };
    expect(JSON.parse(JSON.stringify(alert))).toEqual(alert);
    expect(JSON.parse(JSON.stringify(response))).toEqual(response);
    expect(describeAlertCondition(notification.data.condition, notification.data.currency)).toBe(
      'Precio por encima de 400 USD',
    );
  });
});
