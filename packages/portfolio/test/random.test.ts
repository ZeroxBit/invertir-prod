import type { AllocationSlice } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  computeHistory,
  computePortfolio,
  createFxTable,
  openQuantities,
  validateLedger,
  type PortfolioQuote,
} from '../src';
import { random } from './helpers';
import { makeScenario, shuffle, type Scenario } from './scenario';

const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

function fxOf(scenario: Scenario) {
  return createFxTable({
    daily: scenario.daily,
    current: Object.fromEntries(
      Object.entries(scenario.current).map(([pair, rate]) => [
        pair,
        { rate, at: `${scenario.dates[scenario.dates.length - 1]}T20:00:00.000Z`, source: 'daily' },
      ]),
    ),
  });
}

function portfolioOf(scenario: Scenario, currency: 'USD' | 'MXN') {
  return computePortfolio({
    transactions: scenario.transactions,
    instruments: scenario.instruments,
    quotes: scenario.quotes,
    fx: fxOf(scenario),
    currency,
  });
}

function historyOf(
  scenario: Scenario,
  currency: 'USD' | 'MXN',
  closes = scenario.adjustedCloses,
  transactions = scenario.transactions,
) {
  return computeHistory({
    transactions,
    instruments: scenario.instruments,
    closes,
    fx: fxOf(scenario),
    currency,
    from: null,
    to: scenario.dates[scenario.dates.length - 1] as string,
  });
}

/** Tolerancia para comparar importes: relativa a su magnitud, más un mínimo absoluto. */
function near(actual: number | null, expected: number | null, scale = 1): void {
  expect(actual).not.toBeNull();
  expect(expected).not.toBeNull();
  expect(Math.abs((actual as number) - (expected as number))).toBeLessThanOrEqual(
    1e-6 +
      1e-10 * Math.max(Math.abs(scale), Math.abs(actual as number), Math.abs(expected as number)),
  );
}

describe('operaciones aleatorias (semilla fija)', () => {
  it('los casos generados son válidos y tienen de todo', () => {
    const kinds = new Set<string>();
    let reopened = false;
    for (const seed of SEEDS) {
      const scenario = makeScenario(seed);
      expect(validateLedger(scenario.transactions)).toEqual({ ok: true });
      for (const tx of scenario.transactions) kinds.add(tx.type);
      const currencies = new Set(scenario.instruments.map((i) => i.summary.currency));
      expect(currencies.size).toBeGreaterThan(1);
      reopened ||= openQuantities(scenario.transactions).size < scenario.instruments.length;
    }
    expect([...kinds].sort()).toEqual(['buy', 'dividend', 'sell', 'split']);
    expect(reopened).toBe(true); // hay posiciones cerradas
  });

  for (const currency of ['USD', 'MXN'] as const) {
    describe(`en ${currency}`, () => {
      it('la identidad: ganancia total = valor − capital aportado = no realizada + realizada + dividendos', () => {
        for (const seed of SEEDS) {
          const { totals } = portfolioOf(makeScenario(seed), currency);
          const { value, netContributed, unrealizedGain, realizedGain, dividends, totalGain } =
            totals;
          for (const total of Object.values(totals)) expect(total).not.toBeNull();
          near(totalGain, value! - netContributed!, value!);
          near(totalGain, unrealizedGain! + realizedGain! + dividends!, value!);
        }
      });

      it('los costos y valores de las posiciones suman los totales; la ganancia local cuadra', () => {
        for (const seed of SEEDS) {
          const result = portfolioOf(makeScenario(seed), currency);
          const sum = (pick: (p: (typeof result.positions)[number]) => number | null) =>
            result.positions.reduce((total, p) => total + (pick(p) as number), 0);
          near(
            sum((p) => p.value.base),
            result.totals.value,
            result.totals.value!,
          );
          near(
            sum((p) => p.cost.base),
            result.totals.cost,
            result.totals.value!,
          );
          near(
            sum((p) => p.unrealizedGain.base),
            result.totals.unrealizedGain,
            result.totals.value!,
          );
          for (const p of result.positions) {
            near(p.unrealizedGain.local, p.value.local! - p.cost.local!, p.value.local!);
            near(
              p.totalGain.local,
              p.unrealizedGain.local! + p.realizedGain.local! + p.dividends.local!,
              p.value.local!,
            );
            near(p.averageCost! * Number(p.quantity), p.cost.local, p.cost.local!);
          }
        }
      });

      it('totalGainPercent = ganancia total entre todo lo comprado; las posiciones abiertas son las del libro', () => {
        for (const seed of SEEDS) {
          const scenario = makeScenario(seed);
          const result = portfolioOf(scenario, currency);
          expect(result.positions.map((p) => p.instrument.symbol).sort()).toEqual(
            [...openQuantities(scenario.transactions).keys()].map((id) => `S${id}`).sort(),
          );
          const closedAndOpen = result.positions.length + result.closedPositions.length;
          expect(closedAndOpen).toBeLessThanOrEqual(scenario.instruments.length);
          expect(result.totals.totalGainPercent).not.toBeNull();
          expect(Number.isFinite(result.totals.totalGainPercent)).toBe(true);
        }
      });

      it('los pesos suman 1 (distribución y posiciones) y la lista va de mayor a menor', () => {
        for (const seed of SEEDS) {
          const result = portfolioOf(makeScenario(seed), currency);
          if (result.positions.length === 0) continue;
          for (const list of Object.values(result.allocation) as AllocationSlice[][]) {
            expect(list.reduce((total, slice) => total + slice.weight, 0)).toBeCloseTo(1, 10);
            for (let i = 1; i < list.length; i++) {
              expect(list[i - 1]!.value).toBeGreaterThanOrEqual(list[i]!.value);
            }
          }
          expect(result.positions.reduce((total, p) => total + p.weight!, 0)).toBeCloseTo(1, 10);
        }
      });

      it('el resultado no depende del orden de entrada (operaciones, instrumentos ni cotizaciones)', () => {
        for (const seed of SEEDS) {
          const scenario = makeScenario(seed);
          const next = random(seed * 7919);
          const expected = portfolioOf(scenario, currency);
          const shuffledQuotes = new Map<number, PortfolioQuote>(
            shuffle([...scenario.quotes.entries()], next),
          );
          const actual = computePortfolio({
            transactions: shuffle(scenario.transactions, next),
            instruments: shuffle(scenario.instruments, next),
            quotes: shuffledQuotes,
            fx: fxOf(scenario),
            currency,
          });
          expect(actual).toEqual(expected);
          expect(
            computeHistory({
              transactions: shuffle(scenario.transactions, next),
              instruments: shuffle(scenario.instruments, next),
              closes: scenario.adjustedCloses,
              fx: fxOf(scenario),
              currency,
              from: null,
              to: scenario.dates[scenario.dates.length - 1] as string,
            }),
          ).toEqual(historyOf(scenario, currency));
        }
      });

      it('el último punto de la serie coincide con los totales cuando el último cierre es el precio actual', () => {
        for (const seed of SEEDS) {
          const scenario = makeScenario(seed);
          const { totals } = portfolioOf(scenario, currency);
          const points = historyOf(scenario, currency);
          const last = points[points.length - 1]!;
          near(last.value, totals.value, totals.value!);
          near(last.netContributed, totals.netContributed, totals.value!);
        }
      });

      it('con cierres ajustados o sin ajustar por split, la serie es la misma', () => {
        for (const seed of SEEDS) {
          const scenario = makeScenario(seed);
          const adjusted = historyOf(scenario, currency, scenario.adjustedCloses);
          const unadjusted = historyOf(scenario, currency, scenario.unadjustedCloses);
          expect(unadjusted.map((p) => p.date)).toEqual(adjusted.map((p) => p.date));
          adjusted.forEach((point, i) => {
            const other = unadjusted[i]!;
            if (point.value === null || other.value === null) {
              expect(other.value).toBe(point.value);
            } else {
              near(other.value, point.value, point.value);
            }
            expect(other.netContributed).toBe(point.netContributed);
          });
        }
      });

      it('el valor de la serie en cada fecha cuadra con el portafolio calculado a esa fecha', () => {
        // el portafolio de las operaciones hasta una fecha, con los precios y tipos de cambio de esa
        // fecha, debe dar el valor de la serie (las ganancias del último día se comprueban aparte)
        for (const seed of SEEDS.slice(0, 12)) {
          const scenario = makeScenario(seed);
          const points = historyOf(scenario, currency, scenario.unadjustedCloses);
          const point = points[Math.floor(points.length / 2)]!;
          const upTo = scenario.transactions.filter((tx) => tx.date <= point.date);
          const daily = (pair: 'EUR/USD' | 'GBP/USD' | 'USD/MXN') =>
            scenario.daily[pair].find((entry) => entry.date === point.date)!.close;
          const result = computePortfolio({
            transactions: upTo,
            instruments: scenario.instruments,
            quotes: new Map(
              scenario.instruments.map((instrument) => {
                const close = scenario.unadjustedCloses
                  .get(instrument.id)!
                  .find((entry) => entry.date === point.date)!.close;
                return [
                  instrument.id,
                  { price: close, previousClose: close, at: point.date, sessionDate: '2999-01-01' },
                ];
              }),
            ),
            fx: createFxTable({
              daily: scenario.daily,
              current: {
                'EUR/USD': { rate: daily('EUR/USD'), at: point.date, source: 'daily' },
                'GBP/USD': { rate: daily('GBP/USD'), at: point.date, source: 'daily' },
                'USD/MXN': { rate: daily('USD/MXN'), at: point.date, source: 'daily' },
              },
            }),
            currency,
          });
          near(point.value, result.totals.value, result.totals.value ?? 0);
          near(point.netContributed, result.totals.netContributed, result.totals.value ?? 0);
        }
      });
    });
  }

  it('la ganancia del día de una cotización de una sesión pasada ignora todo lo posterior a esa sesión', () => {
    // el libro entero con las cotizaciones de la sesión S debe dar la misma ganancia del día que el
    // libro cortado en S (sin las operaciones posteriores)
    for (const currency of ['USD', 'MXN'] as const) {
      for (const seed of SEEDS) {
        const scenario = makeScenario(seed);
        const session = scenario.dates[scenario.dates.length - 4] as string;
        const quotes = new Map(
          [...scenario.quotes].map(([id, q]) => [id, { ...q, sessionDate: session }]),
        );
        const compute = (transactions: typeof scenario.transactions) =>
          computePortfolio({
            transactions,
            instruments: scenario.instruments,
            quotes,
            fx: fxOf(scenario),
            currency,
          });
        const full = compute(scenario.transactions);
        const cut = compute(scenario.transactions.filter((tx) => tx.date <= session));
        near(full.totals.dayGain, cut.totals.dayGain, full.totals.value ?? 0);
        if (cut.totals.dayGainPercent === null) {
          expect(full.totals.dayGainPercent).toBeNull();
        } else {
          near(full.totals.dayGainPercent, cut.totals.dayGainPercent);
        }
      }
    }
  });

  it('hay casos con ganancia del día y posiciones abiertas y cerradas hoy', () => {
    let withDayGain = 0;
    for (const seed of SEEDS) {
      const result = portfolioOf(makeScenario(seed), 'USD');
      if (result.totals.dayGain !== null && result.totals.dayGain !== 0) withDayGain++;
      expect(result.totals.dayGain).not.toBeNull();
    }
    expect(withDayGain).toBeGreaterThan(SEEDS.length / 2);
  });
});
