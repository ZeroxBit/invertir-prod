import type { NotificationItem } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { parseNotification, parseNotificationJson } from './notification-parser';

const VALID: NotificationItem = {
  id: 12,
  alertId: 3,
  data: {
    condition: { kind: 'price', direction: 'above', threshold: '200' },
    symbol: 'AAPL',
    name: 'Apple Inc.',
    currency: 'USD',
    value: 201.5,
    reference: null,
    price: 201.5,
    quotedAt: '2026-12-01T15:00:00.000Z',
  },
  simulated: false,
  createdAt: '2026-12-01T15:00:01.000Z',
  readAt: null,
};

const withData = (overrides: Record<string, unknown>) => ({
  ...VALID,
  data: { ...VALID.data, ...overrides },
});

describe('parseNotification', () => {
  it('acepta un aviso válido y lo devuelve igual', () => {
    expect(parseNotification(VALID)).toEqual(VALID);
  });

  it('alertId puede ser null (la alerta se borró) y readAt puede faltar', () => {
    expect(parseNotification({ ...VALID, readAt: undefined, alertId: null })).toEqual({
      ...VALID,
      alertId: null,
      readAt: null,
    });
  });

  it('un aviso leído conserva su readAt', () => {
    expect(parseNotification({ ...VALID, readAt: '2026-12-02T10:00:00.000Z' })?.readAt).toBe(
      '2026-12-02T10:00:00.000Z',
    );
  });

  it('acepta la referencia de las medias móviles y todos los tipos de condición', () => {
    expect(
      parseNotification(
        withData({ condition: { kind: 'sma', direction: 'below', period: 50 }, reference: 190.2 }),
      )?.data,
    ).toMatchObject({
      condition: { kind: 'sma', direction: 'below', period: 50 },
      reference: 190.2,
    });
    expect(
      parseNotification(
        withData({ condition: { kind: 'change_percent', direction: 'below', threshold: '-3' } }),
      ),
    ).not.toBeNull();
    expect(
      parseNotification(
        withData({ condition: { kind: 'rsi', direction: 'below', threshold: '30' } }),
      ),
    ).not.toBeNull();
  });

  it('devuelve una copia limpia: sin campos de más ni en el aviso ni en data', () => {
    const parsed = parseNotification({
      ...VALID,
      secreto: 'x',
      data: { ...VALID.data, extra: 1, condition: { ...VALID.data.condition, otro: 2 } },
    });
    expect(parsed).toEqual(VALID);
    expect(Object.keys(parsed ?? {}).sort()).toEqual(
      ['alertId', 'createdAt', 'data', 'id', 'readAt', 'simulated'].sort(),
    );
  });

  it.each([
    ['null', null],
    ['un texto', 'aviso'],
    ['una lista', [VALID]],
    ['sin id', { ...VALID, id: undefined }],
    ['id texto', { ...VALID, id: '12' }],
    ['id cero', { ...VALID, id: 0 }],
    ['id negativo', { ...VALID, id: -1 }],
    ['id decimal', { ...VALID, id: 1.5 }],
    ['alertId texto', { ...VALID, alertId: '3' }],
    ['alertId decimal', { ...VALID, alertId: 1.5 }],
    ['simulated texto', { ...VALID, simulated: 'no' }],
    ['sin simulated', { ...VALID, simulated: undefined }],
    ['createdAt inválida', { ...VALID, createdAt: 'ayer' }],
    ['sin createdAt', { ...VALID, createdAt: undefined }],
    ['readAt inválida', { ...VALID, readAt: 'ayer' }],
    ['sin data', { ...VALID, data: undefined }],
    ['data texto', { ...VALID, data: 'x' }],
    ['condición desconocida', withData({ condition: { kind: 'volume', direction: 'above' } })],
    ['condición sin umbral', withData({ condition: { kind: 'price', direction: 'above' } })],
    ['símbolo inválido', withData({ symbol: 'no válido' })],
    ['sin nombre', withData({ name: '' })],
    ['sin divisa', withData({ currency: '' })],
    ['valor texto', withData({ value: '201' })],
    ['valor infinito', withData({ value: null })],
    ['precio nulo', withData({ price: null })],
    ['referencia texto', withData({ reference: 'x' })],
    ['quotedAt inválida', withData({ quotedAt: 'ayer' })],
  ])('rechaza %s', (_name, value) => {
    expect(parseNotification(value)).toBeNull();
  });
});

describe('parseNotificationJson', () => {
  it('interpreta un JSON válido', () => {
    expect(parseNotificationJson(JSON.stringify(VALID))).toEqual(VALID);
  });

  it.each(['', '{no es json', 'undefined', '"hola"', '[]', '{}', 'null'])(
    'rechaza "%s"',
    (text) => {
      expect(parseNotificationJson(text)).toBeNull();
    },
  );
});
