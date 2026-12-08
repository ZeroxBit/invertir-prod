import { MAX_OPEN_POSITIONS } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { findLedgerFailure } from './ledger-rules';
import type { LedgerRow } from './ledger.types';

let nextId = 1;
function row(overrides: Partial<LedgerRow> & Pick<LedgerRow, 'type'>): LedgerRow {
  return {
    id: nextId++,
    instrumentId: 1,
    date: '2026-01-10',
    quantity: null,
    price: null,
    amount: null,
    fee: '0',
    splitFrom: null,
    splitTo: null,
    fxRate: null,
    ...overrides,
  };
}
const buy = (quantity: string, overrides: Partial<LedgerRow> = {}) =>
  row({ type: 'buy', quantity, price: '10', ...overrides });
const sell = (quantity: string, overrides: Partial<LedgerRow> = {}) =>
  row({ type: 'sell', quantity, price: '10', ...overrides });
const dividend = (overrides: Partial<LedgerRow> = {}) =>
  row({ type: 'dividend', amount: '5', ...overrides });

describe('findLedgerFailure: cronología', () => {
  it('un libro válido no tiene problemas', () => {
    const before = [buy('10')];
    const after = [...before, sell('4', { date: '2026-02-01' })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1] })).toBeNull();
  });

  it('una venta de más: insufficient_quantity con lo que había y lo que se pedía', () => {
    const before = [buy('10')];
    const after = [...before, sell('11', { date: '2026-02-01' })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1] })).toMatchObject({
      code: 'insufficient_quantity',
      instrumentId: 1,
      date: '2026-02-01',
      available: '10',
      requested: '11',
    });
  });

  it('el problema puede estar en una venta POSTERIOR a la operación que cambia', () => {
    const purchase = buy('10', { id: 100 });
    const later = sell('8', { date: '2026-03-01' });
    const before = [purchase, later];
    // Se borra la compra: la venta del 1 de marzo se queda sin cobertura.
    expect(findLedgerFailure({ before, after: [later], affectedInstrumentIds: [1] })).toMatchObject(
      { code: 'insufficient_quantity', transactionId: later.id, requested: '8' },
    );
  });

  it('un dividendo sin compra antes: dividend_without_position', () => {
    const before = [buy('10', { date: '2026-02-01' })];
    const after = [...before, dividend({ date: '2026-01-15' })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1] })).toMatchObject({
      code: 'dividend_without_position',
      date: '2026-01-15',
    });
  });

  it('solo se validan los instrumentos afectados: un libro ya roto de otro no bloquea', () => {
    const broken = sell('5', { instrumentId: 2 });
    const before = [broken, buy('10')];
    const after = [...before, sell('1', { date: '2026-02-01' })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1] })).toBeNull();
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1, 2] })).toMatchObject({
      code: 'insufficient_quantity',
      instrumentId: 2,
    });
  });
});

describe('findLedgerFailure: máximo de posiciones abiertas', () => {
  /** Una compra de 1 unidad en cada uno de `count` instrumentos distintos (2, 3, ...). */
  const positions = (count: number): LedgerRow[] =>
    Array.from({ length: count }, (_unused, i) => buy('1', { instrumentId: i + 2 }));

  it('abrir la posición que pasa del máximo se rechaza', () => {
    const before = positions(MAX_OPEN_POSITIONS);
    const after = [...before, buy('1', { instrumentId: 1 })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1] })).toEqual({
      code: 'max_open_positions',
      open: MAX_OPEN_POSITIONS + 1,
    });
  });

  it('abrir la última que cabe, no', () => {
    const before = positions(MAX_OPEN_POSITIONS - 1);
    const after = [...before, buy('1', { instrumentId: 1 })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1] })).toBeNull();
  });

  it('comprar más de una posición ya abierta, vender o cobrar un dividendo no abre otra', () => {
    const before = positions(MAX_OPEN_POSITIONS);
    for (const added of [
      buy('1', { instrumentId: 2, date: '2026-02-01' }),
      sell('1', { instrumentId: 2, date: '2026-02-01' }),
      dividend({ instrumentId: 2, date: '2026-02-01' }),
    ]) {
      expect(
        findLedgerFailure({ before, after: [...before, added], affectedInstrumentIds: [2] }),
      ).toBeNull();
    }
  });

  it('si ya se estaba por encima (datos viejos), un cambio que no abre más no se bloquea', () => {
    const before = positions(MAX_OPEN_POSITIONS + 2);
    const after = [...before, buy('1', { instrumentId: 2, date: '2026-02-01' })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [2] })).toBeNull();
    // Pero abrir otra más sí.
    const more = [...before, buy('1', { instrumentId: 1 })];
    expect(findLedgerFailure({ before, after: more, affectedInstrumentIds: [1] })).toMatchObject({
      code: 'max_open_positions',
    });
  });

  it('una posición vendida del todo no cuenta', () => {
    const closed = [
      buy('1', { instrumentId: 99 }),
      sell('1', { instrumentId: 99, date: '2026-01-20' }),
    ];
    const before = [...positions(MAX_OPEN_POSITIONS - 1), ...closed];
    const after = [...before, buy('1', { instrumentId: 1 })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1] })).toBeNull();
  });

  it('la cronología manda sobre el máximo: se informa primero de la venta de más', () => {
    const before = positions(MAX_OPEN_POSITIONS);
    const after = [...before, sell('1', { instrumentId: 1 })];
    expect(findLedgerFailure({ before, after, affectedInstrumentIds: [1] })).toMatchObject({
      code: 'insufficient_quantity',
    });
  });
});
