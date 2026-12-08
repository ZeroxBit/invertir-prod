import {
  majorCurrency,
  type FxPair,
  type FxRateSource,
  type PortfolioCurrency,
} from '@invertir/shared';

import { D, ONE, type Dec } from './decimal';
import { dayNumber, lastAtOrBefore } from './dates';

/** Antigüedad máxima, en días naturales, del cierre diario de un par para usarlo en una fecha. */
export const FX_MAX_AGE_DAYS = 7;

/** Cierre diario de un par de divisas. */
export interface FxClose {
  /** Fecha de la sesión, `YYYY-MM-DD`. */
  date: string;
  /** Cierre: unidades de la divisa de la derecha por una de la izquierda. */
  close: number;
}

/** Tipo de cambio actual de un par. */
export interface FxCurrentRate {
  /** Tipo de cambio. */
  rate: number;
  /** Momento del dato, en formato ISO 8601. */
  at: string;
  /** De dónde sale: la cotización (`quote`) o el último cierre diario (`daily`). */
  source: FxRateSource;
}

/** Datos para crear la tabla de tipos de cambio. */
export interface FxTableInput {
  /** Cierres diarios por par, en orden ascendente de fecha. */
  daily: Partial<Record<FxPair, readonly FxClose[]>>;
  /** Tipo de cambio actual por par. */
  current: Partial<Record<FxPair, FxCurrentRate>>;
}

/** Tipos de cambio para convertir operaciones (históricos) y el valor actual. */
export interface FxTable {
  /**
   * Cierre del par en una fecha: el último cierre en esa fecha o antes, con {@link FX_MAX_AGE_DAYS}
   * días naturales de antigüedad como máximo. `null` si no hay.
   */
  rateAt(pair: string, date: string): number | null;
  /** Tipo de cambio actual del par, o `null` si no hay. */
  current(pair: string): FxCurrentRate | null;
}

/** Cierres de un par preparados para buscar (fechas, número de día y valores en paralelo). */
interface PairCloses {
  closes: FxClose[];
  days: number[];
}

/** `true` si es un tipo de cambio utilizable: un número finito mayor que cero. */
function isUsableRate(rate: number): boolean {
  return Number.isFinite(rate) && rate > 0;
}

/**
 * Crea la tabla de tipos de cambio. Los cierres que no son un número positivo se descartan (cuentan
 * como que faltan).
 *
 * @throws {RangeError} Si los cierres de un par no están en orden ascendente de fecha.
 */
export function createFxTable(input: FxTableInput): FxTable {
  const daily = new Map<string, PairCloses>();
  for (const [pair, source] of Object.entries(input.daily)) {
    if (source === undefined) continue;
    const closes = source.filter((entry) => isUsableRate(entry.close));
    for (let i = 1; i < closes.length; i++) {
      if ((closes[i] as FxClose).date < (closes[i - 1] as FxClose).date) {
        throw new RangeError(`Los cierres de ${pair} no están en orden ascendente de fecha`);
      }
    }
    daily.set(pair, { closes, days: closes.map((entry) => dayNumber(entry.date)) });
  }

  const current = new Map<string, FxCurrentRate>();
  for (const [pair, rate] of Object.entries(input.current)) {
    if (rate !== undefined && isUsableRate(rate.rate)) current.set(pair, rate);
  }

  return {
    rateAt(pair, date) {
      const entry = daily.get(pair);
      if (entry === undefined) return null;
      const index = lastAtOrBefore(entry.closes, date, (item) => item.date);
      if (index < 0) return null;
      if (dayNumber(date) - (entry.days[index] as number) > FX_MAX_AGE_DAYS) return null;
      return (entry.closes[index] as FxClose).close;
    },
    current(pair) {
      return current.get(pair) ?? null;
    },
  };
}

/** Un tipo de cambio que falta: el par y la fecha (`null` si es el tipo de cambio actual). */
export interface MissingRate {
  pair: string;
  date: string | null;
}

/** Avisa de un tipo de cambio que falta. */
export type MissingRateHandler = (missing: MissingRate) => void;

/** Par que convierte una divisa principal a dólares (`EUR/USD`). */
function pairToUsd(major: string): string {
  return `${major}/USD`;
}

/** Par de dólares a la divisa base, o `null` si la base es el dólar. */
function pairFromUsd(base: PortfolioCurrency): string | null {
  return base === 'USD' ? null : `USD/${base}`;
}

/**
 * Pares de los que depende convertir un importe de una divisa a la base con el tipo de cambio actual.
 * Sirve para saber qué tipos de cambio se usan.
 */
export function pairsFor(currency: string, base: PortfolioCurrency): string[] {
  const major = majorCurrency(currency).currency;
  const pairs: string[] = [];
  if (major !== 'USD') pairs.push(pairToUsd(major));
  const toBase = pairFromUsd(base);
  if (toBase !== null) pairs.push(toBase);
  return pairs;
}

/**
 * Convierte un importe de la divisa del instrumento (para `GBX`, en peniques) a la divisa base con el
 * tipo de cambio de una FECHA: importe / divisor × (USD por unidad principal) × (USD a base).
 *
 * Si la operación trae `fxRate` sustituye SOLO al tramo divisa a dólares (con un instrumento en
 * dólares se ignora); el tramo dólares a base sale siempre de la tabla.
 *
 * @returns El importe en la base, o `null` si falta algún tipo de cambio (que se avisa por `onMissing`).
 */
export function convertAt(
  amount: Dec,
  currency: string,
  date: string,
  fxRate: Dec | null,
  base: PortfolioCurrency,
  fx: FxTable,
  onMissing: MissingRateHandler,
): Dec | null {
  const { currency: major, divisor } = majorCurrency(currency);
  let toUsd: Dec | null = ONE;
  if (major !== 'USD') {
    if (fxRate !== null) {
      toUsd = fxRate;
    } else {
      const rate = fx.rateAt(pairToUsd(major), date);
      if (rate === null) onMissing({ pair: pairToUsd(major), date });
      toUsd = rate === null ? null : new D(rate);
    }
  }
  let fromUsd: Dec | null = ONE;
  const basePair = pairFromUsd(base);
  if (basePair !== null) {
    const rate = fx.rateAt(basePair, date);
    if (rate === null) onMissing({ pair: basePair, date });
    fromUsd = rate === null ? null : new D(rate);
  }
  if (toUsd === null || fromUsd === null) return null;
  const inMajor = divisor === 1 ? amount : amount.div(divisor);
  return inMajor.times(toUsd).times(fromUsd);
}

/**
 * Convierte un importe de la divisa del instrumento a la divisa base con el tipo de cambio ACTUAL.
 *
 * @returns El importe en la base, o `null` si falta algún tipo de cambio (que se avisa por `onMissing`).
 */
export function convertNow(
  amount: Dec,
  currency: string,
  base: PortfolioCurrency,
  fx: FxTable,
  onMissing: MissingRateHandler,
): Dec | null {
  const { currency: major, divisor } = majorCurrency(currency);
  let toUsd: Dec | null = ONE;
  if (major !== 'USD') {
    const rate = fx.current(pairToUsd(major));
    if (rate === null) onMissing({ pair: pairToUsd(major), date: null });
    toUsd = rate === null ? null : new D(rate.rate);
  }
  let fromUsd: Dec | null = ONE;
  const basePair = pairFromUsd(base);
  if (basePair !== null) {
    const rate = fx.current(basePair);
    if (rate === null) onMissing({ pair: basePair, date: null });
    fromUsd = rate === null ? null : new D(rate.rate);
  }
  if (toUsd === null || fromUsd === null) return null;
  const inMajor = divisor === 1 ? amount : amount.div(divisor);
  return inMajor.times(toUsd).times(fromUsd);
}
