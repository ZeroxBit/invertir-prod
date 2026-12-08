import type { InstrumentSummary, InstrumentType } from '@invertir/shared';

import {
  createFxTable,
  type DailyClose,
  type FxClose,
  type FxCurrentRate,
  type FxTable,
  type LedgerInstrument,
  type LedgerTransaction,
  type PortfolioQuote,
} from '../src';

/** Instrumento de prueba. */
export function instrument(
  id: number,
  symbol: string,
  options: {
    type?: InstrumentType;
    currency?: string;
    industry?: string | null;
    name?: string;
  } = {},
): LedgerInstrument {
  const summary: InstrumentSummary = {
    symbol,
    name: options.name ?? `${symbol} Inc.`,
    exchange: 'TEST',
    type: options.type ?? 'stock',
    currency: options.currency ?? 'USD',
  };
  return { id, summary, industry: options.industry === undefined ? null : options.industry };
}

/** Contador de ids para que cada operación creada con los atajos tenga el suyo. */
let nextId = 1;

/** Reinicia el contador de ids (para que los tests no dependan del orden de ejecución). */
export function resetIds(): void {
  nextId = 1;
}

interface TradeOptions {
  id?: number;
  fee?: string;
  fxRate?: string;
}

function base(
  instrumentId: number,
  type: LedgerTransaction['type'],
  date: string,
  id: number | undefined,
): LedgerTransaction {
  return {
    id: id ?? nextId++,
    instrumentId,
    type,
    date,
    quantity: null,
    price: null,
    amount: null,
    fee: '0',
    splitFrom: null,
    splitTo: null,
    fxRate: null,
  };
}

/** Compra. */
export function buy(
  instrumentId: number,
  date: string,
  quantity: string,
  price: string,
  options: TradeOptions = {},
): LedgerTransaction {
  return {
    ...base(instrumentId, 'buy', date, options.id),
    quantity,
    price,
    fee: options.fee ?? '0',
    fxRate: options.fxRate ?? null,
  };
}

/** Venta. */
export function sell(
  instrumentId: number,
  date: string,
  quantity: string,
  price: string,
  options: TradeOptions = {},
): LedgerTransaction {
  return { ...buy(instrumentId, date, quantity, price, options), type: 'sell' };
}

/** Dividendo (`amount` es el importe bruto; la retención va en `fee`). */
export function dividend(
  instrumentId: number,
  date: string,
  amount: string,
  options: TradeOptions = {},
): LedgerTransaction {
  return {
    ...base(instrumentId, 'dividend', date, options.id),
    amount,
    fee: options.fee ?? '0',
    fxRate: options.fxRate ?? null,
  };
}

/** Split de `from` a `to` acciones. */
export function split(
  instrumentId: number,
  date: string,
  from: number,
  to: number,
  options: { id?: number } = {},
): LedgerTransaction {
  return { ...base(instrumentId, 'split', date, options.id), splitFrom: from, splitTo: to };
}

/** Cotización de prueba. */
export function quote(
  price: number,
  previousClose: number,
  sessionDate: string,
  at = `${sessionDate}T20:00:00.000Z`,
): PortfolioQuote {
  return { price, previousClose, at, sessionDate };
}

/** Tabla de tipos de cambio con el mismo valor todos los días entre dos fechas. */
export function fxTable(options: {
  daily?: Partial<Record<'EUR/USD' | 'GBP/USD' | 'USD/MXN', readonly FxClose[]>>;
  current?: Partial<Record<'EUR/USD' | 'GBP/USD' | 'USD/MXN', number | FxCurrentRate>>;
}): FxTable {
  const current: Partial<Record<'EUR/USD' | 'GBP/USD' | 'USD/MXN', FxCurrentRate>> = {};
  for (const [pair, value] of Object.entries(options.current ?? {})) {
    current[pair as 'EUR/USD'] =
      typeof value === 'number'
        ? { rate: value, at: '2026-12-07T20:00:00.000Z', source: 'quote' }
        : value;
  }
  return createFxTable({ daily: options.daily ?? {}, current });
}

/** Cierres diarios consecutivos (todos los días naturales) con un valor por fecha. */
export function dailyCloses(startDate: string, values: readonly number[], step = 1): DailyClose[] {
  const start = Date.UTC(
    Number(startDate.slice(0, 4)),
    Number(startDate.slice(5, 7)) - 1,
    Number(startDate.slice(8, 10)),
  );
  return values.map((close, i) => ({
    date: new Date(start + i * step * 86_400_000).toISOString().slice(0, 10),
    close,
  }));
}

/** Generador pseudoaleatorio determinista (mulberry32). */
export function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fechas de días laborables (lunes a viernes) consecutivos desde `startDate`. */
export function businessDays(startDate: string, count: number): string[] {
  const dates: string[] = [];
  let time = Date.UTC(
    Number(startDate.slice(0, 4)),
    Number(startDate.slice(5, 7)) - 1,
    Number(startDate.slice(8, 10)),
  );
  while (dates.length < count) {
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) dates.push(new Date(time).toISOString().slice(0, 10));
    time += 86_400_000;
  }
  return dates;
}
