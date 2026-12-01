import type { Timeframe } from './market';

/**
 * Convenciones de tiempo de la plataforma.
 *
 * - `Candle.time` está en segundos Unix (UTC), no en milisegundos.
 * - Las velas diarias (`1d`), semanales (`1w`) y mensuales (`1M`) llevan como `time` las 00:00 UTC
 *   de la fecha de la sesión. Por ejemplo, la sesión del 2026-11-30 es
 *   `Date.UTC(2026, 10, 30) / 1000`, es decir, `1795996800`.
 * - Las velas intradía (`1m` a `4h`) llevan como `time` el instante UTC en que empiezan.
 */

/** Intervalos intradía (de 1 minuto a 4 horas), de menor a mayor. */
export const INTRADAY_TIMEFRAMES = [
  '1m',
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
] as const satisfies readonly Timeframe[];

/** Intervalo intradía de una vela. */
export type IntradayTimeframe = (typeof INTRADAY_TIMEFRAMES)[number];

/** Indica si un intervalo es intradía (`1m` a `4h`) y no diario, semanal ni mensual. */
export function isIntraday(tf: Timeframe): tf is IntradayTimeframe {
  return (INTRADAY_TIMEFRAMES as readonly Timeframe[]).includes(tf);
}

/**
 * Convierte una fecha a segundos Unix (UTC), descartando los milisegundos.
 * Con una fecha inválida (`Invalid Date`) devuelve `NaN`.
 */
export function toUnixSeconds(date: Date): number {
  return Math.floor(date.getTime() / 1000);
}

/** Convierte segundos Unix (UTC) a `Date`. */
export function fromUnixSeconds(s: number): Date {
  return new Date(s * 1000);
}

/**
 * Convierte la fecha de una sesión (`YYYY-MM-DD`) a los segundos Unix de las 00:00 UTC de ese día,
 * que es el `time` de las velas diarias, semanales y mensuales.
 *
 * @throws {Error} Si el texto no tiene el formato `YYYY-MM-DD` o no es una fecha real
 * (por ejemplo, `2026-02-30`).
 */
export function sessionDateToUnix(isoDate: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    // Comprueba que la fecha no se haya "desbordado" (mes 13, 30 de febrero, etc.).
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    ) {
      return date.getTime() / 1000;
    }
  }
  throw new Error(`Fecha de sesión inválida: "${isoDate}" (se esperaba YYYY-MM-DD)`);
}
