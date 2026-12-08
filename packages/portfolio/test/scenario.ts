import Decimal from 'decimal.js';

import type {
  DailyClose,
  FxClose,
  LedgerInstrument,
  LedgerTransaction,
  PortfolioQuote,
} from '../src';
import { businessDays, random } from './helpers';

/** `Decimal` del generador, con la misma precisión que el paquete. */
const D = Decimal.clone({ precision: 40 });

/** Splits que se generan, incluidos los raros (3 a 2 y 1 a 3). */
const SPLITS: readonly (readonly [number, number])[] = [
  [1, 2],
  [1, 4],
  [3, 2],
  [1, 3],
  [2, 3],
  [1, 10],
];

const CURRENCIES = ['USD', 'EUR', 'GBP', 'GBX', 'USD', 'EUR', 'GBX', 'USD'] as const;
const TYPES = ['stock', 'stock', 'etf', 'etf', 'crypto', 'stock', 'etf', 'stock'] as const;
const INDUSTRIES = ['Software', 'Banks', null, 'Software', null, 'Retail', null, 'Banks'] as const;

/** Un caso de prueba aleatorio, completo y coherente (con las ventas cubiertas). */
export interface Scenario {
  instruments: LedgerInstrument[];
  /** Operaciones en orden aleatorio y con ids aleatorios. */
  transactions: LedgerTransaction[];
  dates: string[];
  /** Cierres ajustados por split (el formato normal del proveedor). */
  adjustedCloses: Map<number, DailyClose[]>;
  /** Los mismos cierres sin ajustar (el precio de cada momento). */
  unadjustedCloses: Map<number, DailyClose[]>;
  /** Cotizaciones del último día, con el último cierre como precio. */
  quotes: Map<number, PortfolioQuote>;
  daily: { 'EUR/USD': FxClose[]; 'GBP/USD': FxClose[]; 'USD/MXN': FxClose[] };
  /** Tipos de cambio actuales: el último cierre diario. */
  current: { 'EUR/USD': number; 'GBP/USD': number; 'USD/MXN': number };
}

/** Un paseo aleatorio de `n` valores positivos que empieza en `start`. */
function walk(next: () => number, n: number, start: number, step: number): number[] {
  const values: number[] = [];
  let value = start;
  for (let i = 0; i < n; i++) {
    values.push(value);
    value *= 1 + (next() - 0.5) * step;
  }
  return values;
}

/** Baraja una lista con el generador dado (Fisher-Yates). */
export function shuffle<T>(items: readonly T[], next: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

/**
 * Genera un caso de prueba aleatorio y reproducible: varias divisas, compras, ventas válidas
 * (parciales y totales, el mismo día que una compra), dividendos y splits (también 3 a 2 y 1 a 3).
 * Las ventas se generan en el orden de aplicación (splits, compras, ventas y dividendos), pero los
 * ids y el orden de la lista son aleatorios.
 */
export function makeScenario(seed: number, sessions = 160): Scenario {
  const next = random(seed);
  const dates = businessDays('2025-01-02', sessions);
  const count = 4 + Math.floor(next() * 5);
  const instruments: LedgerInstrument[] = [];
  const generated: Omit<LedgerTransaction, 'id'>[] = [];
  const adjustedCloses = new Map<number, DailyClose[]>();
  const unadjustedCloses = new Map<number, DailyClose[]>();
  const quotes = new Map<number, PortfolioQuote>();

  for (let index = 0; index < count; index++) {
    const id = index + 1;
    const currency = CURRENCIES[index % CURRENCIES.length] as string;
    const pence = currency === 'GBX';
    const type = TYPES[index % TYPES.length] as 'stock' | 'etf' | 'crypto';
    instruments.push({
      id,
      summary: {
        symbol: `S${id}`,
        name: `Instrumento ${id}`,
        exchange: 'TEST',
        type,
        currency,
      },
      industry: INDUSTRIES[index % INDUSTRIES.length] as string | null,
    });

    // --- Operaciones de este instrumento, aplicadas en el orden del libro ---
    let quantity: Decimal = new D(0);
    let hasBuy = false;
    const splits: { date: string; ratio: number }[] = [];
    const base = (
      date: string,
      type: LedgerTransaction['type'],
    ): Omit<LedgerTransaction, 'id'> => ({
      instrumentId: id,
      type,
      date,
      quantity: null,
      price: null,
      amount: null,
      fee: '0',
      splitFrom: null,
      splitTo: null,
      fxRate: null,
    });
    const fxRate = (): string | null =>
      currency !== 'USD' && next() < 0.25 ? (1 + next() * 0.5).toFixed(4) : null;
    const scale = pence ? 100 : 1;

    for (let i = 0; i < dates.length; i++) {
      const date = dates[i] as string;
      // Las últimas sesiones llevan más actividad para probar la ganancia del día.
      const busy = i >= dates.length - 3 ? 0.25 : 0.07;
      if (next() > busy) continue;
      // 1. split
      if (quantity.gt(0) && next() < 0.12) {
        const [from, to] = SPLITS[Math.floor(next() * SPLITS.length)] as readonly [number, number];
        generated.push({ ...base(date, 'split'), splitFrom: from, splitTo: to });
        splits.push({ date, ratio: to / from });
        quantity = quantity.times(to).div(from);
      }
      // 2. compra
      if (next() < 0.55 || !hasBuy) {
        const bought = ((Math.floor(next() * 200_000) + 1) / 10_000).toFixed(4);
        generated.push({
          ...base(date, 'buy'),
          quantity: bought,
          price: ((10 + next() * 190) * scale).toFixed(2),
          fee: next() < 0.5 ? '0' : (next() * 10).toFixed(2),
          fxRate: fxRate(),
        });
        quantity = quantity.plus(bought);
        hasBuy = true;
      }
      // 3. venta
      if (quantity.gt(0) && next() < 0.4) {
        let sold: string;
        if (next() < 0.3) {
          sold = quantity.toDecimalPlaces(10, Decimal.ROUND_HALF_UP).toFixed();
          quantity = new D(0);
        } else {
          const part = quantity.times(next()).toDecimalPlaces(4, Decimal.ROUND_DOWN);
          sold = part.toFixed();
          quantity = quantity.minus(part);
        }
        if (sold !== '0') {
          generated.push({
            ...base(date, 'sell'),
            quantity: sold,
            price: ((10 + next() * 190) * scale).toFixed(2),
            fee: next() < 0.5 ? '0' : (next() * 10).toFixed(2),
            fxRate: fxRate(),
          });
        }
      }
      // 4. dividendo
      if (hasBuy && next() < 0.25) {
        const amount = (0.5 + next() * 100) * scale;
        generated.push({
          ...base(date, 'dividend'),
          amount: amount.toFixed(2),
          fee: next() < 0.5 ? '0' : (amount * next() * 0.3).toFixed(2),
          fxRate: fxRate(),
        });
      }
    }

    // --- Cierres: ajustados por split y sin ajustar ---
    const start = (20 + next() * 180) * scale;
    const adjusted = walk(next, dates.length, start, 0.04);
    adjustedCloses.set(
      id,
      dates.map((date, i) => ({ date, close: adjusted[i] as number })),
    );
    unadjustedCloses.set(
      id,
      dates.map((date, i) => ({
        date,
        close: splits
          .filter((s) => s.date > date)
          .reduce((price, s) => price * s.ratio, adjusted[i] as number),
      })),
    );
    const last = dates.length - 1;
    quotes.set(id, {
      price: adjusted[last] as number,
      previousClose: adjusted[last - 1] as number,
      at: `${dates[last]}T20:00:00.000Z`,
      sessionDate: dates[last] as string,
    });
  }

  // Ids aleatorios y orden aleatorio: lo que se guardó no tiene por qué estar ordenado.
  const ids = shuffle(
    generated.map((_, i) => i + 1),
    next,
  );
  const transactions = shuffle(
    generated.map((tx, i) => ({ ...tx, id: ids[i] as number })),
    next,
  );

  const fxWalk = (start: number, step: number): FxClose[] =>
    walk(next, dates.length, start, step).map((close, i) => ({ date: dates[i] as string, close }));
  const daily = {
    'EUR/USD': fxWalk(1.08, 0.01),
    'GBP/USD': fxWalk(1.27, 0.01),
    'USD/MXN': fxWalk(18, 0.02),
  };
  const lastOf = (series: FxClose[]): number => (series[series.length - 1] as FxClose).close;
  return {
    instruments,
    transactions,
    dates,
    adjustedCloses,
    unadjustedCloses,
    quotes,
    daily,
    current: {
      'EUR/USD': lastOf(daily['EUR/USD']),
      'GBP/USD': lastOf(daily['GBP/USD']),
      'USD/MXN': lastOf(daily['USD/MXN']),
    },
  };
}
