import type { AllocationSlice } from '@invertir/shared';
import { beforeEach, describe, expect, it } from 'vitest';

import { computePortfolio, type LedgerInstrument, type LedgerTransaction } from '../src';
import { buy, dividend, fxTable, instrument, quote, resetIds, sell, split } from './helpers';

beforeEach(resetIds);

const TODAY = '2026-12-07';

const AAPL = instrument(1, 'AAPL', { industry: 'Electronics' });

/** Calcula el portafolio en dólares sin tipos de cambio (todo en USD). */
function inUsd(
  transactions: LedgerTransaction[],
  quotes: Record<number, ReturnType<typeof quote>>,
  instruments: LedgerInstrument[] = [AAPL],
) {
  return computePortfolio({
    transactions,
    instruments,
    quotes: new Map(Object.entries(quotes).map(([id, q]) => [Number(id), q])),
    fx: fxTable({}),
    currency: 'USD',
  });
}

describe('caso A: costo promedio en USD', () => {
  const transactions = [
    buy(1, '2026-01-05', '10', '100', { fee: '5' }),
    buy(1, '2026-02-02', '10', '120', { fee: '5' }),
    sell(1, '2026-03-02', '5', '130', { fee: '5' }),
    dividend(1, '2026-04-01', '15', { fee: '1.5' }),
  ];
  const result = inUsd(transactions, { 1: quote(140, 138, TODAY) });
  const position = result.positions[0]!;

  it('la posición abierta', () => {
    expect(result.positions).toHaveLength(1);
    expect(position.instrument.symbol).toBe('AAPL');
    expect(position.quantity).toBe('15');
    expect(position.averageCost).toBeCloseTo(110.5, 10);
    expect(position.price).toBe(140);
    expect(position.priceAt).toBe(`${TODAY}T20:00:00.000Z`);
    expect(position.cost).toEqual({ local: 1657.5, base: 1657.5 });
    expect(position.value).toEqual({ local: 2100, base: 2100 });
    expect(position.unrealizedGain).toEqual({ local: 442.5, base: 442.5 });
    expect(position.realizedGain).toEqual({ local: 92.5, base: 92.5 });
    expect(position.dividends).toEqual({ local: 13.5, base: 13.5 });
    expect(position.totalGain).toEqual({ local: 548.5, base: 548.5 });
    expect(position.unrealizedGainPercent).toBeCloseTo(442.5 / 1657.5, 12);
    expect(position.weight).toBe(1);
    expect(position.warnings).toEqual([]);
  });

  it('los totales y la identidad', () => {
    const { totals } = result;
    expect(totals.value).toBe(2100);
    expect(totals.cost).toBe(1657.5);
    expect(totals.netContributed).toBe(1551.5);
    expect(totals.unrealizedGain).toBe(442.5);
    expect(totals.realizedGain).toBe(92.5);
    expect(totals.dividends).toBe(13.5);
    expect(totals.totalGain).toBe(548.5);
    // totalGain = valor − capital neto aportado
    expect(totals.value! - totals.netContributed!).toBe(totals.totalGain);
    expect(totals.totalGainPercent).toBeCloseTo(548.5 / 2210, 12);
  });

  it('la ganancia del día', () => {
    expect(position.dayGain).toEqual({ local: 30, base: 30 });
    expect(position.dayGainPercent).toBeCloseTo(30 / 2070, 12);
    expect(result.totals.dayGain).toBe(30);
    expect(result.totals.dayGainPercent).toBeCloseTo(30 / 2070, 12);
  });

  it('sin avisos, sin posiciones cerradas y sin tipos de cambio', () => {
    expect(result.currency).toBe('USD');
    expect(result.warnings).toEqual([]);
    expect(result.closedPositions).toEqual([]);
    expect(result.fxRates).toEqual([]);
  });

  it('no depende del orden en que llegan las operaciones', () => {
    const shuffled = inUsd([...transactions].reverse(), { 1: quote(140, 138, TODAY) });
    expect(shuffled).toEqual(result);
  });
});

describe('caso B: split 1 a 4 y venta', () => {
  const transactions = [
    buy(1, '2026-01-05', '10', '400'),
    split(1, '2026-06-01', 1, 4),
    sell(1, '2026-07-01', '10', '120'),
  ];
  const result = inUsd(transactions, { 1: quote(110, 108, TODAY) });

  it('realizada 200; quedan 30 con costo 3000', () => {
    const position = result.positions[0]!;
    expect(position.quantity).toBe('30');
    expect(position.cost.local).toBe(3000);
    expect(position.averageCost).toBe(100);
    expect(position.realizedGain.local).toBe(200);
    expect(result.totals.realizedGain).toBe(200);
    expect(position.value.local).toBe(3300);
    expect(position.unrealizedGain.local).toBe(300);
  });
});

describe('caso C: GBX con tipos de cambio por fecha', () => {
  const ETF = instrument(2, 'CSPX.L', { type: 'etf', currency: 'GBX' });
  const fx = fxTable({
    daily: {
      'GBP/USD': [{ date: '2026-01-05', close: 1.25 }],
      'USD/MXN': [{ date: '2026-01-05', close: 18 }],
    },
    current: { 'GBP/USD': 1.3, 'USD/MXN': 20 },
  });
  const transactions = [buy(2, '2026-01-05', '2', '40000', { fee: '500' })];
  const quotes = new Map([[2, quote(42000, 41000, TODAY)]]);

  it('en la divisa local (peniques)', () => {
    const { positions } = computePortfolio({
      transactions,
      instruments: [ETF],
      quotes,
      fx,
      currency: 'USD',
    });
    const position = positions[0]!;
    expect(position.cost.local).toBe(80500);
    expect(position.value.local).toBe(84000);
    expect(position.unrealizedGain.local).toBe(3500);
    expect(position.averageCost).toBe(40250);
  });

  it('en USD: costo 1006,25; valor 1092; no realizada 85,75', () => {
    const result = computePortfolio({
      transactions,
      instruments: [ETF],
      quotes,
      fx,
      currency: 'USD',
    });
    const position = result.positions[0]!;
    expect(position.cost.base).toBeCloseTo(1006.25, 10);
    expect(position.value.base).toBeCloseTo(1092, 10);
    expect(position.unrealizedGain.base).toBeCloseTo(85.75, 10);
    expect(position.dayGain.base).toBeCloseTo(26, 10); // 2000 peniques = 20 GBP = 26 USD
    expect(result.totals.netContributed).toBeCloseTo(1006.25, 10);
    expect(result.fxRates).toEqual([
      { pair: 'GBP/USD', rate: 1.3, at: '2026-12-07T20:00:00.000Z', source: 'quote' },
    ]);
  });

  it('en MXN: costo 18112,5; valor 21840; no realizada 3727,5', () => {
    const result = computePortfolio({
      transactions,
      instruments: [ETF],
      quotes,
      fx,
      currency: 'MXN',
    });
    const position = result.positions[0]!;
    expect(result.currency).toBe('MXN');
    expect(position.cost.base).toBeCloseTo(18112.5, 9);
    expect(position.value.base).toBeCloseTo(21840, 9);
    expect(position.unrealizedGain.base).toBeCloseTo(3727.5, 9);
    expect(position.dayGain.base).toBeCloseTo(520, 9);
    expect(result.totals.value).toBeCloseTo(21840, 9);
    expect(result.totals.totalGain).toBeCloseTo(3727.5, 9);
    expect(result.totals.totalGainPercent).toBeCloseTo(3727.5 / 18112.5, 12);
    expect(result.fxRates.map((rate) => rate.pair)).toEqual(['GBP/USD', 'USD/MXN']);
    expect(result.warnings).toEqual([]);
  });

  it('la ganancia en la base incluye el efecto del tipo de cambio', () => {
    // el precio no cambia: en local no hay ganancia, pero la libra sube de 1,25 a 1,30
    const flat = new Map([[2, quote(40250, 40250, TODAY)]]);
    const result = computePortfolio({
      transactions,
      instruments: [ETF],
      quotes: flat,
      fx,
      currency: 'USD',
    });
    expect(result.positions[0]!.unrealizedGain.local).toBe(0);
    expect(result.positions[0]!.unrealizedGain.base).toBeCloseTo(1006.25 * (1.3 / 1.25 - 1), 10);
  });
});

describe('caso D: compra el mismo día (la sesión de la cotización)', () => {
  it('dayGain 130 y dayGainPercent 130/1520', () => {
    const result = inUsd([buy(1, '2026-11-01', '10', '90'), buy(1, TODAY, '5', '104')], {
      1: quote(110, 100, TODAY),
    });
    expect(result.positions[0]!.dayGain.local).toBe(130);
    expect(result.positions[0]!.dayGainPercent).toBeCloseTo(130 / 1520, 12);
    expect(result.totals.dayGain).toBe(130);
    expect(result.totals.dayGainPercent).toBeCloseTo(130 / 1520, 12);
  });

  it('una compra anterior a la sesión no es "de hoy"', () => {
    const result = inUsd([buy(1, '2026-12-04', '10', '90')], { 1: quote(110, 100, TODAY) });
    expect(result.totals.dayGain).toBe(100);
    expect(result.totals.dayGainPercent).toBeCloseTo(0.1, 12);
  });

  it('una venta de hoy suma lo vendido', () => {
    // se tenían 10 a 100; hoy se venden 4 a 108 y el precio es 110: 6×110 + 4×108 − 10×100 = 92
    const result = inUsd([buy(1, '2026-11-01', '10', '90'), sell(1, TODAY, '4', '108')], {
      1: quote(110, 100, TODAY),
    });
    expect(result.positions[0]!.dayGain.local).toBe(92);
    expect(result.positions[0]!.dayGainPercent).toBeCloseTo(92 / 1000, 12);
  });

  it('un split de hoy ajusta la cantidad con la que empezó la sesión', () => {
    // 10 acciones; hoy split 1 a 2; el cierre anterior ya viene ajustado (50): 20×55 − 20×50
    const result = inUsd([buy(1, '2026-11-01', '10', '90'), split(1, TODAY, 1, 2)], {
      1: quote(55, 50, TODAY),
    });
    expect(result.positions[0]!.dayGain.local).toBe(100);
    expect(result.positions[0]!.dayGainPercent).toBeCloseTo(0.1, 12);
  });

  it('una posición cerrada hoy también cuenta en el total del día', () => {
    // se tenían 10 a cierre 100; hoy se venden todas a 120: ganancia del día 1200 − 1000 = 200
    const result = inUsd([buy(1, '2026-11-01', '10', '90'), sell(1, TODAY, '10', '120')], {
      1: quote(118, 100, TODAY),
    });
    expect(result.positions).toHaveLength(0);
    expect(result.closedPositions).toHaveLength(1);
    expect(result.totals.dayGain).toBe(200);
    expect(result.totals.dayGainPercent).toBeCloseTo(0.2, 12);
  });

  it('una posición cerrada antes de hoy no aporta a la ganancia del día', () => {
    const result = inUsd([buy(1, '2026-11-01', '10', '90'), sell(1, '2026-11-20', '10', '120')], {
      1: quote(118, 100, TODAY),
    });
    expect(result.totals.dayGain).toBe(0);
    expect(result.totals.dayGainPercent).toBeNull();
  });

  it('una posición cerrada sin cotización no aporta ni avisa', () => {
    const result = inUsd([buy(1, '2026-11-01', '10', '90'), sell(1, TODAY, '10', '120')], {});
    expect(result.totals.dayGain).toBe(0);
    expect(result.warnings).toEqual([]);
  });

  it('en la base, la ganancia del día usa el tipo de cambio actual', () => {
    const EUR = instrument(3, 'SAP', { currency: 'EUR' });
    const result = computePortfolio({
      transactions: [buy(3, '2026-11-01', '10', '90', { fxRate: '1.05' })],
      instruments: [EUR],
      quotes: new Map([[3, quote(110, 100, TODAY)]]),
      fx: fxTable({ current: { 'EUR/USD': 1.2 } }),
      currency: 'USD',
    });
    expect(result.positions[0]!.dayGain.local).toBe(100);
    expect(result.positions[0]!.dayGain.base).toBeCloseTo(120, 10);
    expect(result.positions[0]!.dayGainPercent).toBeCloseTo(0.1, 12);
  });
});

describe('ganancia del día: describe la sesión de la cotización', () => {
  // ETF irlandés: la cotización es de la sesión del 3 de diciembre (hoy es el 7, pero el dato es de
  // esa sesión) y se tenían 10 unidades
  const ETF = instrument(2, 'CSPX.L', { type: 'etf' });
  const SESSION = '2026-12-03';
  const quotes = { 2: quote(745, 740, SESSION) };
  const held = buy(2, '2026-11-01', '10', '700');
  const compute = (transactions: LedgerTransaction[]) => inUsd(transactions, quotes, [ETF]);

  it('una compra posterior a la sesión no cuenta: dayGain 50, dayGainPercent 50/7400, valor 15 × 745', () => {
    const result = compute([held, buy(2, '2026-12-04', '5', '750')]);
    const position = result.positions[0]!;
    expect(position.quantity).toBe('15');
    expect(position.value.local).toBe(15 * 745);
    expect(position.dayGain).toEqual({ local: 50, base: 50 });
    expect(position.dayGainPercent).toBeCloseTo(50 / 7400, 12);
    expect(result.totals.dayGain).toBe(50);
    expect(result.totals.dayGainPercent).toBeCloseTo(50 / 7400, 12);
  });

  it('una venta parcial posterior a la sesión tampoco cuenta (las unidades al terminar la sesión eran 10)', () => {
    const result = compute([held, sell(2, '2026-12-04', '4', '750')]);
    const position = result.positions[0]!;
    expect(position.value.local).toBe(6 * 745);
    expect(position.dayGain.local).toBe(50);
    expect(position.dayGainPercent).toBeCloseTo(50 / 7400, 12);
  });

  it('un split posterior a la sesión se ignora en la ganancia del día', () => {
    const result = compute([held, split(2, '2026-12-04', 1, 2)]);
    const position = result.positions[0]!;
    expect(position.quantity).toBe('20');
    expect(position.dayGain.local).toBe(50);
    expect(position.dayGainPercent).toBeCloseTo(50 / 7400, 12);
  });

  it('una venta total posterior a la sesión: la posición está cerrada pero la ganancia de esa sesión cuenta en el total', () => {
    const result = compute([held, sell(2, '2026-12-04', '10', '750')]);
    expect(result.positions).toEqual([]);
    expect(result.closedPositions).toHaveLength(1);
    expect(result.totals.dayGain).toBe(50);
    expect(result.totals.dayGainPercent).toBeCloseTo(50 / 7400, 12);
  });

  it('una posición cuya única compra es posterior a la sesión: dayGain 0 y dayGainPercent null', () => {
    const result = compute([buy(2, '2026-12-04', '10', '750')]);
    const position = result.positions[0]!;
    expect(position.value.local).toBe(7450);
    expect(position.dayGain).toEqual({ local: 0, base: 0 });
    expect(position.dayGainPercent).toBeNull();
    expect(result.totals.dayGain).toBe(0);
    expect(result.totals.dayGainPercent).toBeNull();
  });

  it('las operaciones de la propia sesión sí cuentan, también si luego se vende todo', () => {
    // 5 compradas en la sesión a 742 y vendidas al día siguiente: 5 × 745 − 5 × 742 = 15
    const result = compute([buy(2, SESSION, '5', '742'), sell(2, '2026-12-04', '5', '750')]);
    expect(result.positions).toEqual([]);
    expect(result.totals.dayGain).toBe(15);
    expect(result.totals.dayGainPercent).toBeCloseTo(15 / 3710, 12);
  });

  it('la sesión y lo posterior juntos: solo cuenta lo de la sesión', () => {
    const result = compute([
      held,
      buy(2, SESSION, '2', '742'),
      buy(2, '2026-12-05', '3', '760'),
      sell(2, '2026-12-06', '1', '770'),
    ]);
    const position = result.positions[0]!;
    // al terminar la sesión: 12 unidades; empezó con 10: 12 × 745 − 2 × 742 − 10 × 740
    expect(position.dayGain.local).toBe(12 * 745 - 2 * 742 - 10 * 740);
    expect(position.dayGainPercent).toBeCloseTo(
      (12 * 745 - 2 * 742 - 10 * 740) / (7400 + 1484),
      12,
    );
    expect(position.value.local).toBe(14 * 745);
  });

  it('una posición cerrada antes de la sesión sigue sin aportar', () => {
    const result = compute([held, sell(2, '2026-11-20', '10', '730')]);
    expect(result.totals.dayGain).toBe(0);
    expect(result.totals.dayGainPercent).toBeNull();
  });
});

describe('posiciones cerradas y reabiertas', () => {
  it('una posición cerrada va en closedPositions con realizada, dividendos y fecha de cierre', () => {
    const result = inUsd(
      [
        buy(1, '2026-01-05', '10', '100', { fee: '10' }),
        sell(1, '2026-02-05', '4', '120'),
        sell(1, '2026-03-05', '6', '130', { fee: '10' }),
        dividend(1, '2026-04-05', '20', { fee: '5' }),
      ],
      { 1: quote(140, 138, TODAY) },
    );
    expect(result.positions).toEqual([]);
    expect(result.closedPositions).toHaveLength(1);
    const closed = result.closedPositions[0]!;
    // costo 1010: se vende 4/10 (404) y luego el resto (606)
    // realizada: (480 − 404) + (770 − 606) = 76 + 164 = 240
    expect(closed.realizedGain).toEqual({ local: 240, base: 240 });
    expect(closed.dividends).toEqual({ local: 15, base: 15 });
    expect(closed.totalGain).toEqual({ local: 255, base: 255 });
    expect(closed.closedAt).toBe('2026-03-05');
    expect(result.totals.value).toBe(0);
    expect(result.totals.cost).toBe(0);
    expect(result.totals.realizedGain).toBe(240);
    expect(result.totals.dividends).toBe(15);
    expect(result.totals.totalGain).toBe(255);
    expect(result.totals.netContributed).toBe(-255);
    expect(result.totals.totalGainPercent).toBeCloseTo(255 / 1010, 12);
  });

  it('las cerradas van de la más reciente a la más antigua', () => {
    const MSFT = instrument(2, 'MSFT');
    const NVDA = instrument(3, 'NVDA');
    const result = inUsd(
      [
        buy(1, '2026-01-05', '1', '10'),
        sell(1, '2026-02-01', '1', '10'),
        buy(2, '2026-01-05', '1', '10'),
        sell(2, '2026-05-01', '1', '10'),
        buy(3, '2026-01-05', '1', '10'),
        sell(3, '2026-03-01', '1', '10'),
      ],
      {},
      [AAPL, MSFT, NVDA],
    );
    expect(result.closedPositions.map((c) => c.instrument.symbol)).toEqual([
      'MSFT',
      'NVDA',
      'AAPL',
    ]);
  });

  it('si se cierra y se reabre, el costo promedio empieza de cero y la realizada y los dividendos se acumulan', () => {
    const result = inUsd(
      [
        buy(1, '2026-01-05', '10', '100'),
        sell(1, '2026-02-05', '10', '150'), // realizada 500
        dividend(1, '2026-02-10', '10'),
        buy(1, '2026-03-05', '2', '200'),
      ],
      { 1: quote(210, 205, TODAY) },
    );
    const position = result.positions[0]!;
    expect(result.closedPositions).toEqual([]); // hoy no está en 0
    expect(position.quantity).toBe('2');
    expect(position.averageCost).toBe(200); // no arrastra el 100 de la primera vida
    expect(position.cost.local).toBe(400);
    expect(position.realizedGain.local).toBe(500);
    expect(position.dividends.local).toBe(10);
    expect(position.unrealizedGain.local).toBe(20);
    expect(position.totalGain.local).toBe(530);
  });

  it('polvo: tras vender casi todo, la posición se cierra y el costo residual entra en la realizada', () => {
    const result = inUsd(
      [buy(1, '2026-01-05', '10', '10'), sell(1, '2026-02-05', '9.9999999995', '12')],
      { 1: quote(12, 12, TODAY) },
    );
    expect(result.positions).toEqual([]);
    expect(result.closedPositions).toHaveLength(1);
    // ingreso 9.9999999995 × 12 = 119.999999994; costo total 100
    expect(result.totals.realizedGain).toBeCloseTo(19.999999994, 10);
    expect(result.totals.cost).toBe(0);
    // la identidad sigue cuadrando: ganancia total = valor − capital neto aportado
    expect(result.totals.totalGain).toBeCloseTo(0 - result.totals.netContributed!, 12);
  });

  it('una venta que excede lo disponible en menos de 1e-9 se acepta como venta total', () => {
    const result = inUsd(
      [buy(1, '2026-01-05', '10', '10'), sell(1, '2026-02-05', '10.0000000005', '12')],
      { 1: quote(12, 12, TODAY) },
    );
    expect(result.positions).toEqual([]);
    expect(result.closedPositions[0]!.closedAt).toBe('2026-02-05');
    expect(result.totals.realizedGain).toBeCloseTo(20.000000006, 9);
  });

  it('con un split 3 a 2 se puede vender la cantidad redondeada y se cierra', () => {
    const result = inUsd(
      [
        buy(1, '2026-01-05', '10', '30'),
        split(1, '2026-02-01', 3, 2),
        sell(1, '2026-03-01', '6.6666666667', '60'),
      ],
      { 1: quote(60, 60, TODAY) },
    );
    expect(result.positions).toEqual([]);
    expect(result.closedPositions).toHaveLength(1);
    expect(result.totals.realizedGain).toBeCloseTo(100, 8); // 400 de ingreso − 300 de costo
  });

  it('un split no cambia el costo total, solo la cantidad y el costo promedio', () => {
    const result = inUsd(
      [buy(1, '2026-01-05', '9', '100', { fee: '9' }), split(1, '2026-02-01', 3, 2)],
      { 1: quote(150, 150, TODAY) },
    );
    const position = result.positions[0]!;
    expect(position.quantity).toBe('6');
    expect(position.cost.local).toBe(909);
    expect(position.averageCost).toBeCloseTo(151.5, 10);
  });

  it('la cantidad con periodo infinito se enseña redondeada a 10 decimales', () => {
    const result = inUsd([buy(1, '2026-01-05', '10', '30'), split(1, '2026-02-01', 3, 2)], {
      1: quote(60, 60, TODAY),
    });
    expect(result.positions[0]!.quantity).toBe('6.6666666667');
  });
});

describe('divisas', () => {
  const EUR = instrument(3, 'SAP', { currency: 'EUR' });

  it('el fxRate de la operación sustituye al tramo divisa a dólares', () => {
    const fx = fxTable({
      daily: { 'EUR/USD': [{ date: '2026-01-05', close: 1.05 }] },
      current: { 'EUR/USD': 1.2 },
    });
    const withRate = computePortfolio({
      transactions: [buy(3, '2026-01-05', '10', '100', { fxRate: '1.10' })],
      instruments: [EUR],
      quotes: new Map([[3, quote(100, 100, TODAY)]]),
      fx,
      currency: 'USD',
    });
    expect(withRate.positions[0]!.cost.base).toBeCloseTo(1100, 10);
    expect(withRate.positions[0]!.value.base).toBeCloseTo(1200, 10);
    const automatic = computePortfolio({
      transactions: [buy(3, '2026-01-05', '10', '100')],
      instruments: [EUR],
      quotes: new Map([[3, quote(100, 100, TODAY)]]),
      fx,
      currency: 'USD',
    });
    expect(automatic.positions[0]!.cost.base).toBeCloseTo(1050, 10);
  });

  it('en un instrumento en USD el fxRate se ignora', () => {
    const result = inUsd([buy(1, '2026-01-05', '10', '100', { fxRate: '1.5' })], {
      1: quote(100, 100, TODAY),
    });
    expect(result.positions[0]!.cost.base).toBe(1000);
  });

  it('el tramo dólares a pesos sale siempre de la tabla, aunque haya fxRate', () => {
    const result = computePortfolio({
      transactions: [buy(3, '2026-01-05', '10', '100', { fxRate: '1.10' })],
      instruments: [EUR],
      quotes: new Map([[3, quote(100, 100, TODAY)]]),
      fx: fxTable({
        daily: { 'USD/MXN': [{ date: '2026-01-05', close: 17 }] },
        current: { 'EUR/USD': 1.2, 'USD/MXN': 20 },
      }),
      currency: 'MXN',
    });
    expect(result.positions[0]!.cost.base).toBeCloseTo(1000 * 1.1 * 17, 8);
    expect(result.positions[0]!.value.base).toBeCloseTo(1000 * 1.2 * 20, 8);
  });

  it('los dividendos y las ventas se convierten con el tipo de cambio de su fecha', () => {
    const result = computePortfolio({
      transactions: [
        buy(3, '2026-01-05', '10', '100'),
        dividend(3, '2026-02-05', '50', { fee: '10' }),
        sell(3, '2026-03-05', '10', '110'),
      ],
      instruments: [EUR],
      quotes: new Map(),
      fx: fxTable({
        daily: {
          'EUR/USD': [
            { date: '2026-01-05', close: 1.0 },
            { date: '2026-02-05', close: 1.1 },
            { date: '2026-03-05', close: 1.2 },
          ],
        },
        current: { 'EUR/USD': 1.3 },
      }),
      currency: 'USD',
    });
    expect(result.totals.dividends).toBeCloseTo(40 * 1.1, 10);
    // vendió por 1100 EUR a 1,2 y costó 1000 EUR a 1,0: realizada en USD = 1320 − 1000
    expect(result.totals.realizedGain).toBeCloseTo(320, 10);
    expect(result.totals.netContributed).toBeCloseTo(1000 - 1320 - 44, 10);
    expect(result.totals.totalGain).toBeCloseTo(320 + 44, 10);
    expect(result.closedPositions[0]!.realizedGain.local).toBe(100);
  });
});

describe('datos que faltan', () => {
  const MSFT = instrument(2, 'MSFT');

  it('un precio que falta deja null el valor y la no realizada, pero no la realizada ni los dividendos', () => {
    const result = inUsd(
      [
        buy(1, '2026-01-05', '10', '100'),
        sell(1, '2026-02-05', '4', '120'),
        dividend(1, '2026-03-05', '10'),
      ],
      {},
    );
    const position = result.positions[0]!;
    expect(position.price).toBeNull();
    expect(position.priceAt).toBeNull();
    expect(position.value).toEqual({ local: null, base: null });
    expect(position.unrealizedGain).toEqual({ local: null, base: null });
    expect(position.dayGain).toEqual({ local: null, base: null });
    expect(position.totalGain).toEqual({ local: null, base: null });
    expect(position.unrealizedGainPercent).toBeNull();
    expect(position.dayGainPercent).toBeNull();
    expect(position.weight).toBeNull();
    expect(position.cost).toEqual({ local: 600, base: 600 });
    expect(position.realizedGain).toEqual({ local: 80, base: 80 });
    expect(position.dividends).toEqual({ local: 10, base: 10 });
    expect(position.warnings).toEqual([{ code: 'missing_price', symbol: 'AAPL' }]);
    expect(result.warnings).toEqual([{ code: 'missing_price', symbol: 'AAPL' }]);
    // los totales que dependen del precio son null; los demás no
    expect(result.totals.value).toBeNull();
    expect(result.totals.unrealizedGain).toBeNull();
    expect(result.totals.totalGain).toBeNull();
    expect(result.totals.totalGainPercent).toBeNull();
    expect(result.totals.dayGain).toBeNull();
    expect(result.totals.dayGainPercent).toBeNull();
    expect(result.totals.cost).toBe(600);
    expect(result.totals.realizedGain).toBe(80);
    expect(result.totals.dividends).toBe(10);
    expect(result.totals.netContributed).toBe(1000 - 480 - 10);
  });

  it('un total es null si falta el precio de una sola posición, y la distribución solo cuenta las que tienen valor', () => {
    const result = inUsd(
      [buy(1, '2026-01-05', '10', '100'), buy(2, '2026-01-05', '5', '200')],
      { 2: quote(220, 210, TODAY) },
      [AAPL, MSFT],
    );
    expect(result.totals.value).toBeNull();
    expect(result.positions.map((p) => p.instrument.symbol)).toEqual(['MSFT', 'AAPL']); // sin valor, al final
    expect(result.allocation.byInstrument).toEqual([
      { key: 'MSFT', label: 'MSFT', value: 1100, weight: 1 },
    ]);
    expect(result.positions[0]!.weight).toBe(1);
    expect(result.positions[1]!.weight).toBeNull();
    expect(result.warnings).toEqual([{ code: 'missing_price', symbol: 'AAPL' }]);
  });

  it('un precio no válido (NaN o negativo) cuenta como que falta', () => {
    for (const price of [Number.NaN, -1, Number.POSITIVE_INFINITY]) {
      const result = inUsd([buy(1, '2026-01-05', '10', '100')], { 1: quote(price, 100, TODAY) });
      expect(result.positions[0]!.value.local).toBeNull();
      expect(result.warnings).toEqual([{ code: 'missing_price', symbol: 'AAPL' }]);
    }
  });

  describe('tipo de cambio histórico', () => {
    const EUR = instrument(3, 'SAP', { currency: 'EUR' });
    const fx = fxTable({ current: { 'EUR/USD': 1.2 } }); // sin cierres diarios
    const result = computePortfolio({
      transactions: [buy(3, '2026-01-05', '10', '100'), buy(3, '2026-02-05', '10', '100')],
      instruments: [EUR],
      quotes: new Map([[3, quote(110, 100, TODAY)]]),
      fx,
      currency: 'USD',
    });
    const position = result.positions[0]!;

    it('deja null lo que depende del costo en la base, pero lo local sigue calculándose', () => {
      expect(position.cost).toEqual({ local: 2000, base: null });
      expect(position.value.local).toBe(2200);
      expect(position.value.base).toBeCloseTo(2640, 10);
      expect(position.unrealizedGain).toEqual({ local: 200, base: null });
      expect(position.totalGain).toEqual({ local: 200, base: null });
      expect(position.unrealizedGainPercent).toBeNull();
      // lo que no depende del costo sigue calculándose
      expect(position.dayGain.base).toBeCloseTo(240, 10);
      expect(position.dayGainPercent).toBeCloseTo(0.1, 12);
    });

    it('los totales que dependen de él son null', () => {
      expect(result.totals.cost).toBeNull();
      expect(result.totals.netContributed).toBeNull();
      expect(result.totals.unrealizedGain).toBeNull();
      expect(result.totals.totalGain).toBeNull();
      expect(result.totals.totalGainPercent).toBeNull();
      expect(result.totals.value).toBeCloseTo(2640, 10);
    });

    it('avisa del par y la fecha, una sola vez', () => {
      expect(result.warnings).toEqual([
        { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-01-05' },
        { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-02-05' },
      ]);
      expect(position.warnings).toEqual(result.warnings);
    });
  });

  it('un tipo de cambio histórico que falta en una venta deja null la realizada en la base', () => {
    const EUR = instrument(3, 'SAP', { currency: 'EUR' });
    const result = computePortfolio({
      transactions: [buy(3, '2026-01-05', '10', '100'), sell(3, '2026-03-05', '10', '120')],
      instruments: [EUR],
      quotes: new Map(),
      fx: fxTable({ daily: { 'EUR/USD': [{ date: '2026-01-05', close: 1.1 }] } }),
      currency: 'USD',
    });
    const closed = result.closedPositions[0]!;
    expect(closed.realizedGain).toEqual({ local: 200, base: null });
    expect(closed.totalGain).toEqual({ local: 200, base: null });
    expect(result.totals.realizedGain).toBeNull();
    expect(result.warnings).toEqual([
      { code: 'missing_fx_rate', symbol: 'EUR/USD', date: '2026-03-05' },
    ]);
  });

  it('un tipo de cambio actual que falta deja null el valor en la base y avisa sin fecha, una sola vez', () => {
    const EUR = instrument(3, 'SAP', { currency: 'EUR' });
    const EUR2 = instrument(4, 'ASML', { currency: 'EUR' });
    const result = computePortfolio({
      transactions: [buy(3, '2026-01-05', '10', '100'), buy(4, '2026-01-05', '10', '100')],
      instruments: [EUR, EUR2],
      quotes: new Map([
        [3, quote(110, 100, TODAY)],
        [4, quote(110, 100, TODAY)],
      ]),
      fx: fxTable({ daily: { 'EUR/USD': [{ date: '2026-01-05', close: 1.1 }] } }),
      currency: 'USD',
    });
    expect(result.positions[0]!.value).toEqual({ local: 1100, base: null });
    expect(result.positions[0]!.cost.base).toBeCloseTo(1100, 10);
    expect(result.positions[0]!.unrealizedGain).toEqual({ local: 100, base: null });
    expect(result.totals.value).toBeNull();
    expect(result.totals.totalGain).toBeNull();
    expect(result.warnings).toEqual([{ code: 'missing_fx_rate', symbol: 'EUR/USD' }]);
    expect(result.positions[1]!.warnings).toEqual([{ code: 'missing_fx_rate', symbol: 'EUR/USD' }]);
    expect(result.fxRates).toEqual([]);
    expect(result.allocation.byInstrument).toEqual([]);
  });

  it('con la base en pesos, falta USD/MXN y se avisa con ese par', () => {
    const result = inUsd([buy(1, '2026-01-05', '10', '100')], { 1: quote(110, 100, TODAY) });
    const inPesos = computePortfolio({
      transactions: [buy(1, '2026-01-05', '10', '100')],
      instruments: [AAPL],
      quotes: new Map([[1, quote(110, 100, TODAY)]]),
      fx: fxTable({}),
      currency: 'MXN',
    });
    expect(result.positions[0]!.value.base).toBe(1100);
    expect(inPesos.positions[0]!.value).toEqual({ local: 1100, base: null });
    expect(inPesos.warnings).toEqual([
      { code: 'missing_fx_rate', symbol: 'USD/MXN', date: '2026-01-05' },
      { code: 'missing_fx_rate', symbol: 'USD/MXN' },
    ]);
  });

  it('una divisa no admitida se avisa como un par que falta', () => {
    const JPY = instrument(5, 'SONY', { currency: 'JPY' });
    const result = computePortfolio({
      transactions: [buy(5, '2026-01-05', '10', '100')],
      instruments: [JPY],
      quotes: new Map([[5, quote(110, 100, TODAY)]]),
      fx: fxTable({}),
      currency: 'USD',
    });
    expect(result.positions[0]!.value.base).toBeNull();
    expect(result.warnings.map((w) => w.symbol)).toContain('JPY/USD');
  });
});

describe('portafolio vacío', () => {
  it('totales en 0 y porcentajes null', () => {
    const result = inUsd([], {}, []);
    expect(result.totals).toEqual({
      value: 0,
      cost: 0,
      netContributed: 0,
      unrealizedGain: 0,
      realizedGain: 0,
      dividends: 0,
      totalGain: 0,
      totalGainPercent: null,
      dayGain: 0,
      dayGainPercent: null,
    });
    expect(result.positions).toEqual([]);
    expect(result.closedPositions).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.fxRates).toEqual([]);
    expect(result.allocation).toEqual({
      byInstrument: [],
      byType: [],
      byIndustry: [],
      byCurrency: [],
    });
  });

  it('con instrumentos sin operaciones también está vacío', () => {
    expect(inUsd([], {}, [AAPL]).positions).toEqual([]);
  });
});

describe('distribución', () => {
  const instruments = [
    instrument(1, 'AAPL', { industry: 'Electronics' }),
    instrument(2, 'MSFT', { industry: 'Software' }),
    instrument(3, 'XOM', { industry: 'Electronics' }),
    instrument(4, 'NOIND'),
    instrument(5, 'CSPX.L', { type: 'etf', currency: 'GBX', industry: 'Ignorada' }),
    instrument(6, 'BTC/USD', { type: 'crypto' }),
    instrument(7, 'VWCE.DE', { type: 'etf', currency: 'EUR' }),
    instrument(8, 'VUSA.L', { type: 'etf', currency: 'GBP' }),
  ];
  const fx = fxTable({
    daily: {
      'GBP/USD': [{ date: '2026-01-05', close: 1 }],
      'EUR/USD': [{ date: '2026-01-05', close: 1 }],
    },
    current: { 'GBP/USD': 1, 'EUR/USD': 1 },
  });
  const result = computePortfolio({
    transactions: instruments.map((i) => buy(i.id, '2026-01-05', '1', '1')),
    instruments,
    quotes: new Map([
      [1, quote(300, 300, TODAY)],
      [2, quote(200, 200, TODAY)],
      [3, quote(100, 100, TODAY)],
      [4, quote(50, 50, TODAY)],
      [5, quote(15000, 15000, TODAY)], // 150 GBP
      [6, quote(100, 100, TODAY)],
      [7, quote(80, 80, TODAY)],
      [8, quote(20, 20, TODAY)],
    ]),
    fx,
    currency: 'USD',
  });
  // total: 300 + 200 + 100 + 50 + 150 + 100 + 80 + 20 = 1000

  it('por instrumento, de mayor a menor, con la fracción del total', () => {
    expect(result.allocation.byInstrument.map((s) => [s.key, s.value, s.weight])).toEqual([
      ['AAPL', 300, 0.3],
      ['MSFT', 200, 0.2],
      ['CSPX.L', 150, 0.15],
      ['BTC/USD', 100, 0.1], // a igualdad de valor, por clave
      ['XOM', 100, 0.1],
      ['VWCE.DE', 80, 0.08],
      ['NOIND', 50, 0.05],
      ['VUSA.L', 20, 0.02],
    ]);
  });

  it('por tipo, con los nombres en español', () => {
    expect(result.allocation.byType).toEqual([
      { key: 'stock', label: 'Acciones', value: 650, weight: 0.65 },
      { key: 'etf', label: 'ETF', value: 250, weight: 0.25 },
      { key: 'crypto', label: 'Criptomonedas', value: 100, weight: 0.1 },
    ]);
  });

  it('por industria: ETF, Criptomonedas y Sin clasificar', () => {
    expect(result.allocation.byIndustry.map((s) => [s.key, s.value])).toEqual([
      ['Electronics', 400],
      ['ETF', 250],
      ['Software', 200],
      ['Criptomonedas', 100],
      ['Sin clasificar', 50],
    ]);
  });

  it('por divisa: GBX se agrupa con GBP', () => {
    expect(result.allocation.byCurrency.map((s) => [s.key, s.value])).toEqual([
      ['USD', 750],
      ['GBP', 170],
      ['EUR', 80],
    ]);
  });

  it('los pesos suman 1 en todas las listas y coinciden con el peso de cada posición', () => {
    for (const list of Object.values(result.allocation) as AllocationSlice[][]) {
      expect(list.reduce((sum, slice) => sum + slice.weight, 0)).toBeCloseTo(1, 12);
    }
    for (const position of result.positions) {
      const slice = result.allocation.byInstrument.find(
        (s) => s.key === position.instrument.symbol,
      );
      expect(position.weight).toBe(slice!.weight);
    }
  });

  it('las posiciones van de mayor a menor valor', () => {
    expect(result.positions.map((p) => p.instrument.symbol)).toEqual([
      'AAPL',
      'MSFT',
      'CSPX.L',
      'BTC/USD',
      'XOM',
      'VWCE.DE',
      'NOIND',
      'VUSA.L',
    ]);
  });

  it('los tipos de cambio usados, en el orden de FX_PAIRS', () => {
    expect(result.fxRates.map((rate) => rate.pair)).toEqual(['EUR/USD', 'GBP/USD']);
  });
});

describe('entradas inválidas', () => {
  it('una operación de un instrumento desconocido lanza un error', () => {
    expect(() => inUsd([buy(9, '2026-01-05', '1', '10')], {})).toThrow(RangeError);
  });

  it('un libro incoherente (venta de más) lanza un error', () => {
    expect(() =>
      inUsd([buy(1, '2026-01-05', '1', '10'), sell(1, '2026-02-05', '2', '10')], {}),
    ).toThrow(/supera lo que se tenía/);
  });

  it('una cotización con una fecha de sesión inválida lanza un error', () => {
    expect(() =>
      inUsd([buy(1, '2026-01-05', '1', '10')], { 1: quote(10, 10, '2026-13-45') }),
    ).toThrow(RangeError);
  });

  it('no modifica las entradas', () => {
    const transactions = [sell(1, '2026-02-05', '4', '120'), buy(1, '2026-01-05', '10', '100')];
    const copy = structuredClone(transactions);
    inUsd(transactions, { 1: quote(1, 1, TODAY) });
    expect(transactions).toEqual(copy);
  });
});
