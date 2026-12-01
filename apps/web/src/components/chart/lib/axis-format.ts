import { isIntraday, type Timeframe } from '@invertir/shared';
import { formatDateTime, formatSessionDate, NO_VALUE } from '@/lib/format';

/**
 * Valores de `TickMarkType` de Lightweight Charts (año, mes, día, hora y hora con segundos). Se
 * repiten aquí para no importar la librería en la lógica pura.
 */
export const TICK_YEAR = 0;
export const TICK_MONTH = 1;
export const TICK_DAY = 2;
export const TICK_TIME = 3;
export const TICK_TIME_SECONDS = 4;

const LOCALE = 'es-MX';

const formats = new Map<string, Intl.DateTimeFormat>();

/** Formato en UTC: los `time` desplazados a la zona del navegador se leen como si fueran UTC. */
function utcFormat(key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(LOCALE, { timeZone: 'UTC', ...options });
    formats.set(key, format);
  }
  return format;
}

/**
 * Etiqueta de una marca del eje de tiempo, en es-MX. `time` es el del gráfico (en intradía, ya
 * desplazado a la zona del navegador, así que se lee en UTC). Devuelve `null` si `time` no es un
 * número, para que la librería use su formato.
 */
export function formatTickMark(time: unknown, tickType: number): string | null {
  if (typeof time !== 'number' || !Number.isFinite(time)) return null;
  const date = new Date(time * 1000);
  switch (tickType) {
    case TICK_YEAR:
      return utcFormat('year', { year: 'numeric' }).format(date);
    case TICK_MONTH:
      return utcFormat('month', { month: 'short' }).format(date);
    case TICK_DAY:
      return utcFormat('day', { day: 'numeric' }).format(date);
    case TICK_TIME:
      return utcFormat('time', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(
        date,
      );
    case TICK_TIME_SECONDS:
      return utcFormat('seconds', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).format(date);
    default:
      return null;
  }
}

/**
 * Etiqueta de la fecha bajo el crosshair en el eje de tiempo. `time` es el del gráfico (intradía:
 * desplazado a la zona del navegador): `1 dic 2026, 08:30` en intradía, `1 dic 2026` en 1D y 1S y
 * `dic 2026` en 1M.
 */
export function formatCrosshairTime(time: unknown, interval: Timeframe): string {
  if (typeof time !== 'number' || !Number.isFinite(time)) return NO_VALUE;
  if (isIntraday(interval)) return formatDateTime(time, { timeZone: 'UTC' });
  if (interval === '1M') {
    return utcFormat('month-year', { month: 'short', year: 'numeric' }).format(
      new Date(time * 1000),
    );
  }
  return formatSessionDate(time);
}

/**
 * Fecha de una vela para la leyenda, a partir de su `time` REAL (sin desplazar): en intradía en la
 * zona indicada y con su abreviatura (`1 dic 2026, 08:30 GMT-6`); en 1D y 1S la fecha de sesión y
 * en 1M el mes.
 */
export function formatCandleTime(time: number, interval: Timeframe, timeZone?: string): string {
  if (isIntraday(interval)) {
    return formatDateTime(time, { ...(timeZone ? { timeZone } : {}), showTimeZone: true });
  }
  if (interval === '1M') {
    return utcFormat('month-year', { month: 'short', year: 'numeric' }).format(
      new Date(time * 1000),
    );
  }
  return formatSessionDate(time);
}
