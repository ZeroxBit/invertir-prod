import type { InstrumentType, Timeframe } from '@invertir/shared';

/** Tablas de velas de las que se lee (hypertables de TimescaleDB). */
export type CandleSource = 'candles_1m' | 'candles_1d';

/** Zona horaria de la sesión de EE.UU.: las velas intradía se anclan a su apertura. */
export const US_SESSION_TIMEZONE = 'America/New_York';

/**
 * Origen de los buckets de la sesión de EE.UU.: las 09:30 de Nueva York de un lunes
 * (2001-01-01 09:30 EST = 14:30 UTC). Con la variante de `time_bucket` con zona horaria, el
 * bucket se calcula en hora LOCAL de Nueva York, así que las 09:30 se mantienen en invierno
 * (UTC-5) y en verano (UTC-4) sin tocar nada. Como 24 horas son múltiplo exacto de todos los
 * anchos intradía (5m, 15m, 30m, 1h y 4h), cada día se reancla a las 09:30.
 */
export const US_SESSION_ORIGIN = '2001-01-01T14:30:00.000Z';

/**
 * Origen de los buckets en UTC: las 00:00 UTC del lunes 2001-01-01, que además es día 1 de mes.
 * Así las velas semanales caen en lunes y las mensuales en día 1.
 */
export const UTC_ORIGIN = '2001-01-01T00:00:00.000Z';

/**
 * Plan para obtener las velas de un intervalo.
 *
 * Los planes que leen de `candles_1d` pueden llevar `provisionalTimezone`: entonces la fuente es
 * `candles_1d` MÁS una vela diaria provisional por cada sesión de `candles_1m` posterior a la última
 * vela diaria (la del día en curso, que el worker solo escribe al cierre). Es la zona horaria con la
 * que se calcula la fecha de esa sesión.
 */
export type CandlePlan =
  /** Velas guardadas tal cual (`1m` y `1d`). */
  | { kind: 'direct'; source: CandleSource; provisionalTimezone?: string }
  /** Velas calculadas al consultar con `time_bucket`. */
  | {
      kind: 'bucket';
      source: CandleSource;
      /** Ver {@link CandlePlan}. */
      provisionalTimezone?: string;
      /** Ancho del bucket, como intervalo de PostgreSQL (`'1 hour'`). */
      width: string;
      /** Zona horaria con la que se calculan los buckets. */
      timezone: string;
      /** Instante (ISO 8601) al que se alinean los buckets. */
      origin: string;
    };

/** Ancho de bucket de los intervalos que se calculan al consultar. */
const BUCKET_WIDTHS = {
  '5m': '5 minutes',
  '15m': '15 minutes',
  '30m': '30 minutes',
  '1h': '1 hour',
  '4h': '4 hours',
  '1w': '1 week',
  '1M': '1 month',
} as const satisfies Partial<Record<Timeframe, string>>;

/**
 * Indica si las velas intradía del tipo de instrumento se anclan a la apertura de la sesión de
 * EE.UU. (acciones, ETF, índices y bonos) o a UTC (divisas, criptomonedas y materias primas,
 * que cotizan casi 24 horas y no tienen una sesión que anclar).
 */
export function usesUsSessionAlignment(type: InstrumentType): boolean {
  return type !== 'forex' && type !== 'crypto' && type !== 'commodity';
}

/**
 * Zona horaria con la que se calcula la fecha de la sesión de las velas diarias provisionales:
 * Nueva York para acciones y ETF de EE.UU. (la sesión del 15:00 ET de un día de verano son las 19:00
 * UTC, pero tras el cierre la fecha UTC ya puede ser la del día siguiente) y UTC para divisas,
 * cripto y materias primas.
 */
export function provisionalTimezoneFor(type: InstrumentType): string {
  return usesUsSessionAlignment(type) ? US_SESSION_TIMEZONE : 'UTC';
}

/**
 * Decide de qué tabla y cómo se obtienen las velas de un intervalo.
 *
 * - `1m` y `1d`: directas.
 * - `5m`, `15m`, `30m`, `1h` y `4h`: `time_bucket` sobre `candles_1m`, alineado a las 09:30 de
 *   Nueva York (acciones y ETF) o a UTC (divisas y cripto).
 * - `1w` y `1M`: `time_bucket` sobre `candles_1d`, en UTC (semana en lunes, mes en día 1).
 *
 * @param provisionalDaily Si es `true` (el instrumento tiene intradía), `1d`, `1w` y `1M` incluyen
 * la vela diaria provisional de la sesión en curso, calculada con las velas de 1 minuto.
 */
export function planCandles(
  interval: Timeframe,
  type: InstrumentType,
  provisionalDaily = false,
): CandlePlan {
  const provisional = provisionalDaily ? { provisionalTimezone: provisionalTimezoneFor(type) } : {};
  switch (interval) {
    case '1m':
      return { kind: 'direct', source: 'candles_1m' };
    case '1d':
      return { kind: 'direct', source: 'candles_1d', ...provisional };
    case '1w':
    case '1M':
      return {
        kind: 'bucket',
        source: 'candles_1d',
        width: BUCKET_WIDTHS[interval],
        timezone: 'UTC',
        origin: UTC_ORIGIN,
        ...provisional,
      };
    case '5m':
    case '15m':
    case '30m':
    case '1h':
    case '4h':
      return {
        kind: 'bucket',
        source: 'candles_1m',
        width: BUCKET_WIDTHS[interval],
        ...(usesUsSessionAlignment(type)
          ? { timezone: US_SESSION_TIMEZONE, origin: US_SESSION_ORIGIN }
          : { timezone: 'UTC', origin: UTC_ORIGIN }),
      };
  }
}
