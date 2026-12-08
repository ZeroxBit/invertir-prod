import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { sortAlerts, toAlertItem } from './alerts.mapper';
import type { AlertRecord } from './alerts.types';

function record(overrides: Partial<AlertRecord> = {}): AlertRecord {
  return {
    id: 1,
    kind: 'price',
    direction: 'above',
    threshold: new Prisma.Decimal('200.00000000'),
    period: null,
    status: 'active',
    armed: true,
    armedAfterSession: null,
    note: null,
    lastValue: null,
    lastEvaluatedAt: null,
    triggeredAt: null,
    triggeredValue: null,
    createdAt: new Date('2026-03-01T10:00:00.000Z'),
    instrument: {
      id: 1,
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      micCode: 'XNGS',
      type: 'stock',
      currency: 'USD',
    },
    ...overrides,
  };
}

describe('toAlertItem', () => {
  it('una alerta activa sin evaluar', () => {
    expect(toAlertItem(record())).toEqual({
      id: 1,
      instrument: {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        type: 'stock',
        currency: 'USD',
        micCode: 'XNGS',
      },
      condition: { kind: 'price', direction: 'above', threshold: '200' },
      status: 'active',
      armed: true,
      note: null,
      lastValue: null,
      lastEvaluatedAt: null,
      triggeredAt: null,
      triggeredValue: null,
      createdAt: '2026-03-01T10:00:00.000Z',
    });
  });

  it('una disparada lleva las fechas en ISO y los valores', () => {
    const item = toAlertItem(
      record({
        status: 'triggered',
        lastValue: 201.5,
        lastEvaluatedAt: new Date('2026-03-02T15:00:00.000Z'),
        triggeredAt: new Date('2026-03-02T15:00:00.000Z'),
        triggeredValue: 201.5,
      }),
    );
    expect(item).toMatchObject({
      status: 'triggered',
      lastValue: 201.5,
      lastEvaluatedAt: '2026-03-02T15:00:00.000Z',
      triggeredAt: '2026-03-02T15:00:00.000Z',
      triggeredValue: 201.5,
    });
  });

  it('no expone los campos internos (armedAfterSession)', () => {
    const item = toAlertItem(record({ armedAfterSession: new Date('2026-03-09T00:00:00Z') }));
    expect(item).not.toHaveProperty('armedAfterSession');
  });
});

describe('sortAlerts', () => {
  const at = (day: number) => new Date(Date.UTC(2026, 2, day, 10));

  it('disparadas (la más reciente primero), activas y pausadas', () => {
    const alerts = [
      record({ id: 1, status: 'paused', createdAt: at(9) }),
      record({ id: 2, status: 'active', createdAt: at(1) }),
      record({ id: 3, status: 'triggered', triggeredAt: at(5), createdAt: at(1) }),
      record({ id: 4, status: 'triggered', triggeredAt: at(6), createdAt: at(1) }),
      record({ id: 5, status: 'active', createdAt: at(8) }),
      record({ id: 6, status: 'paused', createdAt: at(2) }),
    ];
    expect(sortAlerts(alerts).map((alert) => alert.id)).toEqual([4, 3, 5, 2, 1, 6]);
  });

  it('una disparada se ordena por el momento del disparo, no por su creación', () => {
    const alerts = [
      record({ id: 1, status: 'triggered', triggeredAt: at(2), createdAt: at(20) }),
      record({ id: 2, status: 'triggered', triggeredAt: at(10), createdAt: at(1) }),
    ];
    expect(sortAlerts(alerts).map((alert) => alert.id)).toEqual([2, 1]);
  });

  it('con la misma fecha, la de mayor id primero (orden estable y determinista)', () => {
    const alerts = [
      record({ id: 1, createdAt: at(1) }),
      record({ id: 3, createdAt: at(1) }),
      record({ id: 2, createdAt: at(1) }),
    ];
    expect(sortAlerts(alerts).map((alert) => alert.id)).toEqual([3, 2, 1]);
  });

  it('no modifica la lista original y no falla con una lista vacía', () => {
    const alerts = [
      record({ id: 1, status: 'paused' }),
      record({ id: 2, status: 'triggered', triggeredAt: at(1) }),
    ];
    const sorted = sortAlerts(alerts);
    expect(alerts.map((alert) => alert.id)).toEqual([1, 2]);
    expect(sorted).not.toBe(alerts);
    expect(sortAlerts([])).toEqual([]);
  });

  it('una disparada sin triggeredAt (dato raro) no rompe el orden', () => {
    const alerts = [
      record({ id: 1, status: 'triggered', triggeredAt: null, createdAt: at(1) }),
      record({ id: 2, status: 'triggered', triggeredAt: at(3) }),
    ];
    expect(sortAlerts(alerts).map((alert) => alert.id)).toEqual([2, 1]);
  });
});
