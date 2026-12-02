import {
  TECHNICAL_DEFAULT_TIMEFRAME,
  TECHNICAL_TIMEFRAMES,
  isIntraday,
  type TechnicalTimeframe,
} from '@invertir/shared';
import { instrumentHref } from '@/lib/links';

/** Texto de cada temporalidad en la interfaz. */
export const TIMEFRAME_LABELS: Readonly<Record<TechnicalTimeframe, string>> = {
  '5m': '5 min',
  '15m': '15 min',
  '30m': '30 min',
  '1h': '1 h',
  '4h': '4 h',
  '1d': 'Diario',
  '1w': 'Semanal',
  '1M': 'Mensual',
};

/** Comprueba si un valor es una temporalidad del análisis técnico (distingue `1m` de `1M`). */
export function isTechnicalTimeframe(value: unknown): value is TechnicalTimeframe {
  return typeof value === 'string' && (TECHNICAL_TIMEFRAMES as readonly string[]).includes(value);
}

/** Dirección de la pestaña de análisis técnico: `/instrumento/<slug>/tecnico[?interval=…]`. */
export function technicalHref(symbol: string, interval?: TechnicalTimeframe): string {
  const base = instrumentHref(symbol, 'tecnico');
  // La temporalidad por defecto no hace falta en la URL.
  return interval && interval !== TECHNICAL_DEFAULT_TIMEFRAME
    ? `${base}?interval=${interval}`
    : base;
}

/** Aviso que se muestra cuando no se pudo usar la temporalidad pedida en la URL. */
export type IntervalNotice =
  /** El valor de `interval` no es una temporalidad válida. */
  | { kind: 'invalid'; requested: string }
  /** El instrumento solo tiene velas diarias y se pidió una temporalidad intradía. */
  | { kind: 'daily-only'; requested: TechnicalTimeframe };

export interface ResolvedInterval {
  interval: TechnicalTimeframe;
  notice: IntervalNotice | null;
}

/**
 * Temporalidad de la pestaña a partir de `searchParams.interval`:
 *
 * - sin valor, la diaria (`1d`) y sin aviso;
 * - un valor que no es una temporalidad del análisis (`2h`, `1m`, `1D`, repetido…): la diaria, con
 *   aviso `invalid`;
 * - una temporalidad intradía en un instrumento sin datos intradía (ETF irlandeses): la diaria, con
 *   aviso `daily-only`.
 */
export function resolveInterval(
  raw: string | string[] | undefined,
  hasIntraday: boolean,
): ResolvedInterval {
  if (raw === undefined) return { interval: TECHNICAL_DEFAULT_TIMEFRAME, notice: null };
  if (typeof raw !== 'string' || !isTechnicalTimeframe(raw)) {
    return {
      interval: TECHNICAL_DEFAULT_TIMEFRAME,
      notice: { kind: 'invalid', requested: Array.isArray(raw) ? raw.join(', ') : raw },
    };
  }
  if (!hasIntraday && isIntraday(raw)) {
    return {
      interval: TECHNICAL_DEFAULT_TIMEFRAME,
      notice: { kind: 'daily-only', requested: raw },
    };
  }
  return { interval: raw, notice: null };
}

/** Frase del aviso de {@link IntervalNotice}, en español. */
export function describeIntervalNotice(notice: IntervalNotice): string {
  if (notice.kind === 'daily-only') {
    return `Este instrumento solo tiene velas diarias: no hay análisis de ${TIMEFRAME_LABELS[notice.requested]}. Se muestra el diario.`;
  }
  return `La temporalidad «${notice.requested}» no es válida. Se muestra el análisis diario.`;
}

/** Las temporalidades diarias o mayores tienen como `asOf` la fecha de la sesión (00:00 UTC). */
export function isSessionTimeframe(interval: string): boolean {
  return interval === '1d' || interval === '1w' || interval === '1M';
}
