import { beforeEach, describe, expect, it } from 'vitest';

import { openQuantities, sortLedger, validateLedger } from '../src';
import { buy, dividend, resetIds, sell, split } from './helpers';

beforeEach(resetIds);

describe('sortLedger', () => {
  it('ordena por fecha', () => {
    const sorted = sortLedger([
      buy(1, '2026-03-01', '1', '10'),
      buy(1, '2026-01-01', '1', '10'),
      buy(1, '2026-02-01', '1', '10'),
    ]);
    expect(sorted.map((tx) => tx.date)).toEqual(['2026-01-01', '2026-02-01', '2026-03-01']);
  });

  it('el mismo día: splits, compras, ventas y dividendos', () => {
    const sorted = sortLedger([
      dividend(1, '2026-05-05', '1', { id: 1 }),
      sell(1, '2026-05-05', '1', '10', { id: 2 }),
      buy(1, '2026-05-05', '1', '10', { id: 3 }),
      split(1, '2026-05-05', 1, 2, { id: 4 }),
    ]);
    expect(sorted.map((tx) => tx.type)).toEqual(['split', 'buy', 'sell', 'dividend']);
  });

  it('a igualdad de fecha y tipo, por id', () => {
    const sorted = sortLedger([
      buy(1, '2026-05-05', '1', '10', { id: 30 }),
      buy(2, '2026-05-05', '1', '10', { id: 10 }),
      buy(1, '2026-05-05', '1', '10', { id: 20 }),
    ]);
    expect(sorted.map((tx) => tx.id)).toEqual([10, 20, 30]);
  });

  it('devuelve una copia y no modifica la entrada', () => {
    const input = [buy(1, '2026-03-01', '1', '10'), buy(1, '2026-01-01', '1', '10')];
    const copy = [...input];
    const sorted = sortLedger(input);
    expect(input).toEqual(copy);
    expect(sorted).not.toBe(input);
  });
});

describe('validateLedger', () => {
  it('un libro vacío es válido', () => {
    expect(validateLedger([])).toEqual({ ok: true });
  });

  it('compras, ventas parciales, dividendos y splits válidos', () => {
    expect(
      validateLedger([
        buy(1, '2026-01-05', '10', '100'),
        split(1, '2026-02-01', 1, 4),
        sell(1, '2026-03-01', '40', '30'),
        dividend(1, '2026-04-01', '5'),
      ]),
    ).toEqual({ ok: true });
  });

  it('insufficient_quantity: la venta supera lo que se tenía, con fecha y cantidades en texto', () => {
    const result = validateLedger([
      buy(1, '2026-01-05', '10', '100', { id: 1 }),
      sell(1, '2026-02-01', '10.5', '100', { id: 2 }),
    ]);
    expect(result).toEqual({
      ok: false,
      code: 'insufficient_quantity',
      instrumentId: 1,
      transactionId: 2,
      date: '2026-02-01',
      available: '10',
      requested: '10.5',
    });
  });

  it('insufficient_quantity: vender antes de comprar', () => {
    const result = validateLedger([
      sell(1, '2026-01-01', '1', '100', { id: 1 }),
      buy(1, '2026-02-01', '5', '100', { id: 2 }),
    ]);
    expect(result).toMatchObject({
      ok: false,
      code: 'insufficient_quantity',
      date: '2026-01-01',
      available: '0',
      requested: '1',
    });
  });

  it('insufficient_quantity: la cantidad disponible tiene en cuenta los splits', () => {
    const result = validateLedger([
      buy(1, '2026-01-05', '10', '400'),
      split(1, '2026-02-01', 1, 4),
      sell(1, '2026-03-01', '41', '100'),
    ]);
    expect(result).toMatchObject({ ok: false, available: '40', requested: '41' });
  });

  it('insufficient_quantity: el disponible de un split 3 a 2 se redondea a 10 decimales', () => {
    const result = validateLedger([
      buy(1, '2026-01-05', '10', '100'),
      split(1, '2026-02-01', 3, 2),
      sell(1, '2026-03-01', '7', '100'),
    ]);
    expect(result).toMatchObject({ ok: false, available: '6.6666666667', requested: '7' });
  });

  it('devuelve el PRIMER problema en orden cronológico, aunque haya varios y de distintos instrumentos', () => {
    const result = validateLedger([
      sell(2, '2026-03-01', '1', '10', { id: 1 }),
      sell(1, '2026-02-01', '1', '10', { id: 2 }),
      dividend(3, '2026-01-15', '1', { id: 3 }),
    ]);
    expect(result).toMatchObject({
      ok: false,
      code: 'dividend_without_position',
      instrumentId: 3,
      date: '2026-01-15',
    });
  });

  it('dividend_without_position: dividendo sin ninguna compra en esa fecha o antes', () => {
    expect(
      validateLedger([dividend(1, '2026-01-05', '5', { id: 9 }), buy(1, '2026-02-01', '1', '10')]),
    ).toEqual({
      ok: false,
      code: 'dividend_without_position',
      instrumentId: 1,
      transactionId: 9,
      date: '2026-01-05',
    });
  });

  it('un dividendo el mismo día de la compra es válido', () => {
    expect(
      validateLedger([
        dividend(1, '2026-01-05', '5', { id: 1 }),
        buy(1, '2026-01-05', '1', '10', { id: 2 }),
      ]),
    ).toEqual({ ok: true });
  });

  it('un dividendo después de vender todo es válido (se cobra más tarde)', () => {
    expect(
      validateLedger([
        buy(1, '2026-01-05', '10', '10'),
        sell(1, '2026-02-05', '10', '12'),
        dividend(1, '2026-03-05', '5'),
      ]),
    ).toEqual({ ok: true });
  });

  it('las compras de otro instrumento no amparan un dividendo', () => {
    expect(
      validateLedger([buy(2, '2026-01-05', '10', '10'), dividend(1, '2026-02-05', '5')]),
    ).toMatchObject({ ok: false, code: 'dividend_without_position', instrumentId: 1 });
  });

  describe('caso E: el mismo día, una venta con id menor que la compra que la cubre', () => {
    it('es válido porque las compras se aplican antes que las ventas', () => {
      expect(
        validateLedger([
          sell(1, '2026-05-05', '5', '10', { id: 1 }),
          buy(1, '2026-05-05', '5', '9', { id: 2 }),
        ]),
      ).toEqual({ ok: true });
    });

    it('y un split del mismo día se aplica antes que la venta', () => {
      expect(
        validateLedger([
          buy(1, '2026-01-05', '10', '100', { id: 1 }),
          sell(1, '2026-05-05', '20', '10', { id: 2 }),
          split(1, '2026-05-05', 1, 2, { id: 3 }),
        ]),
      ).toEqual({ ok: true });
    });
  });

  describe('polvo (1e-9)', () => {
    it('una venta que excede lo disponible en menos de 1e-9 se acepta como venta total', () => {
      expect(
        validateLedger([
          buy(1, '2026-01-05', '10', '100'),
          sell(1, '2026-02-05', '10.0000000005', '100'),
        ]),
      ).toEqual({ ok: true });
    });

    it('un exceso de 1e-9 o más no se acepta', () => {
      expect(
        validateLedger([
          buy(1, '2026-01-05', '10', '100'),
          sell(1, '2026-02-05', '10.000000001', '100'),
        ]),
      ).toMatchObject({ ok: false, code: 'insufficient_quantity' });
    });

    it('tras un split 3 a 2 se puede vender la cantidad redondeada que enseña la web', () => {
      expect(
        validateLedger([
          buy(1, '2026-01-05', '10', '100'),
          split(1, '2026-02-01', 3, 2),
          sell(1, '2026-03-01', '6.6666666667', '100'),
        ]),
      ).toEqual({ ok: true });
    });

    it('tras vender casi todo, la posición queda cerrada y no se puede vender el resto', () => {
      expect(
        validateLedger([
          buy(1, '2026-01-05', '10', '100'),
          sell(1, '2026-02-05', '9.9999999995', '100'),
          sell(1, '2026-03-05', '0.000000002', '100'),
        ]),
      ).toMatchObject({ ok: false, code: 'insufficient_quantity', available: '0' });
    });
  });

  it('lanza un error con una operación mal formada', () => {
    expect(() => validateLedger([buy(1, '2026-01-05', 'abc', '100')])).toThrow(RangeError);
    expect(() => validateLedger([buy(1, '2026-02-30', '1', '100')])).toThrow(RangeError);
    expect(() => validateLedger([{ ...buy(1, '2026-01-05', '1', '100'), quantity: null }])).toThrow(
      RangeError,
    );
    expect(() => validateLedger([{ ...split(1, '2026-01-05', 1, 2), splitTo: null }])).toThrow(
      RangeError,
    );
  });
});

describe('openQuantities', () => {
  it('solo las posiciones abiertas, con la cantidad en texto', () => {
    const open = openQuantities([
      buy(1, '2026-01-05', '10', '100'),
      buy(2, '2026-01-05', '3.5', '100'),
      sell(2, '2026-02-05', '3.5', '100'),
      buy(3, '2026-01-05', '1', '100'),
      sell(3, '2026-02-05', '0.25', '100'),
    ]);
    expect([...open.entries()]).toEqual([
      [1, '10'],
      [3, '0.75'],
    ]);
  });

  it('aplica los splits', () => {
    expect([
      ...openQuantities([buy(1, '2026-01-05', '10', '400'), split(1, '2026-06-01', 1, 4)]),
    ]).toEqual([[1, '40']]);
  });

  it('una posición cerrada con polvo no aparece', () => {
    expect(
      openQuantities([
        buy(1, '2026-01-05', '10', '100'),
        sell(1, '2026-02-05', '9.9999999995', '100'),
      ]).size,
    ).toBe(0);
  });

  it('se puede reabrir una posición cerrada', () => {
    expect([
      ...openQuantities([
        buy(1, '2026-01-05', '10', '100'),
        sell(1, '2026-02-05', '10', '100'),
        buy(1, '2026-03-05', '2', '100'),
      ]),
    ]).toEqual([[1, '2']]);
  });

  it('no valida: una venta de más se toma como venta total', () => {
    expect(
      openQuantities([buy(1, '2026-01-05', '1', '100'), sell(1, '2026-02-05', '5', '100')]).size,
    ).toBe(0);
  });

  it('por instrumentId ascendente, sin depender del orden de entrada', () => {
    const open = openQuantities([buy(5, '2026-01-05', '1', '1'), buy(2, '2026-01-06', '1', '1')]);
    expect([...open.keys()]).toEqual([2, 5]);
  });

  it('sin operaciones, vacío', () => {
    expect(openQuantities([]).size).toBe(0);
  });
});
