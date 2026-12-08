import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { conditionFromColumns, conditionToColumns, toAlertCondition } from './alert-condition';

describe('toAlertCondition (forma de lo que viene de fuera)', () => {
  it.each([
    [{ kind: 'price', direction: 'above', threshold: '200' }],
    [{ kind: 'change_percent', direction: 'below', threshold: '-3.5' }],
    [{ kind: 'rsi', direction: 'below', threshold: '30' }],
    [{ kind: 'sma', direction: 'above', period: 50 }],
  ])('acepta %j', (value) => {
    expect(toAlertCondition(value)).toEqual(value);
  });

  it('devuelve una copia con solo los campos de su tipo', () => {
    expect(
      toAlertCondition({ kind: 'sma', direction: 'above', period: 20, threshold: '9', extra: 1 }),
    ).toEqual({ kind: 'sma', direction: 'above', period: 20 });
    expect(
      toAlertCondition({ kind: 'price', direction: 'above', threshold: '1', period: 3, extra: 1 }),
    ).toEqual({ kind: 'price', direction: 'above', threshold: '1' });
  });

  it.each([
    null,
    undefined,
    'price',
    5,
    [],
    {},
    { kind: 'volume', direction: 'above', threshold: '1' },
    { kind: 'price', direction: 'up', threshold: '1' },
    { kind: 'price', direction: 'above' },
    { kind: 'price', direction: 'above', threshold: 1 },
    { kind: 'price', direction: 'above', threshold: '1e3' },
    { kind: 'price', direction: 'above', threshold: ' 1' },
    { kind: 'price', direction: 'above', threshold: '' },
    { kind: 'sma', direction: 'above', period: 30 },
    { kind: 'sma', direction: 'above' },
  ])('rechaza %j', (value) => {
    expect(toAlertCondition(value)).toBeNull();
  });
});

describe('conditionFromColumns', () => {
  it('el umbral sale sin ceros de relleno ni notación científica', () => {
    expect(
      conditionFromColumns({
        kind: 'price',
        direction: 'above',
        threshold: new Prisma.Decimal('200.00000000'),
        period: null,
      }),
    ).toEqual({ kind: 'price', direction: 'above', threshold: '200' });
    expect(
      conditionFromColumns({
        kind: 'change_percent',
        direction: 'below',
        threshold: new Prisma.Decimal('-0.00000001'),
        period: null,
      }),
    ).toEqual({ kind: 'change_percent', direction: 'below', threshold: '-0.00000001' });
  });

  it('la media móvil lleva el periodo y no el umbral', () => {
    expect(
      conditionFromColumns({ kind: 'sma', direction: 'below', threshold: null, period: 100 }),
    ).toEqual({ kind: 'sma', direction: 'below', period: 100 });
  });

  it('el RSI no expone el periodo (siempre 14)', () => {
    expect(
      conditionFromColumns({
        kind: 'rsi',
        direction: 'above',
        threshold: new Prisma.Decimal('70'),
        period: 14,
      }),
    ).toEqual({ kind: 'rsi', direction: 'above', threshold: '70' });
  });
});

describe('conditionToColumns', () => {
  it('precio y cambio %: umbral y sin periodo', () => {
    expect(conditionToColumns({ kind: 'price', direction: 'above', threshold: '200.50' })).toEqual({
      kind: 'price',
      direction: 'above',
      threshold: '200.50',
      period: null,
    });
    expect(
      conditionToColumns({ kind: 'change_percent', direction: 'below', threshold: '-3' }),
    ).toEqual({ kind: 'change_percent', direction: 'below', threshold: '-3', period: null });
  });

  it('RSI: periodo 14, como pide el CHECK de la BD', () => {
    expect(conditionToColumns({ kind: 'rsi', direction: 'below', threshold: '30' })).toEqual({
      kind: 'rsi',
      direction: 'below',
      threshold: '30',
      period: 14,
    });
  });

  it('media móvil: periodo y sin umbral, como pide el CHECK de la BD', () => {
    expect(conditionToColumns({ kind: 'sma', direction: 'above', period: 200 })).toEqual({
      kind: 'sma',
      direction: 'above',
      threshold: null,
      period: 200,
    });
  });
});
