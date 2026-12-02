import { isIntraday, type CandlesQuery, type Timeframe } from '@invertir/shared';
import { INTERVAL_SECONDS } from './options';
import { warmupSeconds, type VisibleSpec } from './indicators/warmup';

/** Rangos rápidos, de menor a mayor. */
export const RANGE_IDS = ['1D', '5D', '1M', '3M', '6M', 'YTD', '1A', '5A', 'MAX'] as const;

/** Rango rápido del gráfico (`YTD` es lo que va del año; `MAX` todo el histórico). */
export type RangeId = (typeof RANGE_IDS)[number];

/** Comprueba si un valor desconocido es un {@link RangeId}. */
export function isRangeId(value: unknown): value is RangeId {
  return typeof value === 'string' && (RANGE_IDS as readonly string[]).includes(value);
}

/** Máximo de velas que admite la API en una petición. */
export const MAX_CANDLES = 5000;

/** Velas que se piden cuando no hay un rango (intervalo elegido a mano que no encaja en él). */
export const LAST_CANDLES = 500;

/** Un intervalo "encaja" en un rango si lo parte en al menos tantas velas. */
export const MIN_FIT_CANDLES = 10;

/** Días de histórico que se suponen para `MAX` al decidir si un intervalo encaja. */
const MAX_RANGE_DAYS = 365 * 50;

const DAY_SECONDS = 86_400;

interface RangeSpec {
  label: string;
  /** Nombre completo, para lectores de pantalla. */
  name: string;
  /** Intervalo con datos intradía. */
  interval: Timeframe;
  /** Intervalo cuando el instrumento solo tiene velas diarias. */
  dailyInterval: Timeframe;
  /** Días que retrocede el `from` (`null`: `YTD` empieza el 1 de enero y `MAX` no tiene `from`). */
  days: number | null;
  /** Días del `from` con velas diarias, si hacen falta más que `days` para dibujar algo. */
  dailyDays?: number;
  /** Velas que se piden si el rango no tiene ninguna (fin de semana, festivo). */
  fallbackLimit: number;
}

/**
 * Tabla de rangos rápidos: qué intervalo piden y cuánto retroceden.
 *
 * | Rango | Intervalo | Sin intradía | `from` (UTC)                      |
 * | ----- | --------- | ------------ | --------------------------------- |
 * | 1D    | 5m        | 1D           | ahora - 1 día (4 días sin intradía) |
 * | 5D    | 15m       | 1D           | ahora - 5 días (8 sin intradía)   |
 * | 1M    | 1h        | 1D           | ahora - 30 días                   |
 * | 3M    | 1D        | 1D           | ahora - 91 días                   |
 * | 6M    | 1D        | 1D           | ahora - 182 días                  |
 * | YTD   | 1D        | 1D           | 1 de enero del año en curso       |
 * | 1A    | 1D        | 1D           | ahora - 365 días                  |
 * | 5A    | 1S        | 1S           | ahora - 1826 días                 |
 * | Máx   | 1M        | 1M           | sin `from`: todo el histórico     |
 *
 * Con `1D` de intervalo el `from` se redondea a las 00:00 UTC (las velas diarias empiezan ahí).
 * Con velas diarias, "1D" y "5D" retroceden más (4 y 8 días): una sola vela no dibuja un gráfico.
 */
export const RANGES: Readonly<Record<RangeId, RangeSpec>> = {
  '1D': {
    label: '1D',
    name: '1 día',
    interval: '5m',
    dailyInterval: '1d',
    days: 1,
    dailyDays: 4,
    fallbackLimit: 80,
  },
  '5D': {
    label: '5D',
    name: '5 días',
    interval: '15m',
    dailyInterval: '1d',
    days: 5,
    dailyDays: 8,
    fallbackLimit: 140,
  },
  '1M': {
    label: '1M',
    name: '1 mes',
    interval: '1h',
    dailyInterval: '1d',
    days: 30,
    fallbackLimit: 160,
  },
  '3M': {
    label: '3M',
    name: '3 meses',
    interval: '1d',
    dailyInterval: '1d',
    days: 91,
    fallbackLimit: LAST_CANDLES,
  },
  '6M': {
    label: '6M',
    name: '6 meses',
    interval: '1d',
    dailyInterval: '1d',
    days: 182,
    fallbackLimit: LAST_CANDLES,
  },
  YTD: {
    label: 'YTD',
    name: 'Lo que va del año',
    interval: '1d',
    dailyInterval: '1d',
    days: null,
    fallbackLimit: LAST_CANDLES,
  },
  '1A': {
    label: '1A',
    name: '1 año',
    interval: '1d',
    dailyInterval: '1d',
    days: 365,
    fallbackLimit: LAST_CANDLES,
  },
  '5A': {
    label: '5A',
    name: '5 años',
    interval: '1w',
    dailyInterval: '1w',
    days: 1826,
    fallbackLimit: LAST_CANDLES,
  },
  MAX: {
    label: 'Máx',
    name: 'Todo el histórico',
    interval: '1M',
    dailyInterval: '1M',
    days: null,
    fallbackLimit: LAST_CANDLES,
  },
};

/** Rangos que muestra la versión compacta. */
export const COMPACT_RANGE_IDS: readonly RangeId[] = ['1D', '1M', '1A', '5A'];

/** Selección del gráfico: el intervalo y el rango que lo acompaña (`null`: últimas 500 velas). */
export interface Selection {
  interval: Timeframe;
  range: RangeId | null;
}

/** Un instrumento sin intradía (ETF irlandeses) solo admite intervalos de un día o más. */
export function isIntervalAvailable(interval: Timeframe, intraday: boolean): boolean {
  return intraday || !isIntraday(interval);
}

/** Selección que produce pulsar un rango: su intervalo habitual (el diario si no hay intradía). */
export function rangeSelection(range: RangeId, intraday: boolean): Selection {
  const spec = RANGES[range];
  return { interval: intraday ? spec.interval : spec.dailyInterval, range };
}

/** Días que abarca un rango, para estimar cuántas velas caben (YTD cuenta como un año). */
function rangeDays(range: RangeId, interval: Timeframe): number {
  const spec = RANGES[range];
  if (range === 'MAX') return MAX_RANGE_DAYS;
  if (spec.days === null) return 365;
  return !isIntraday(interval) && spec.dailyDays !== undefined ? spec.dailyDays : spec.days;
}

/**
 * Un intervalo encaja en un rango si el rango se parte en entre 10 y 5000 velas, contando las 24
 * horas del día (el peor caso: cripto y divisas). Por ejemplo, 15m encaja en 1M (2880) pero no en
 * 3M (8736), y 1D no encaja en 1D ni en 5D (menos de 10 velas).
 */
export function intervalFitsRange(interval: Timeframe, range: RangeId): boolean {
  const count = (rangeDays(range, interval) * DAY_SECONDS) / INTERVAL_SECONDS[interval];
  return count >= MIN_FIT_CANDLES && count <= MAX_CANDLES;
}

/** Elegir un intervalo a mano: se mantiene el rango si encaja y, si no, se piden las últimas 500. */
export function selectInterval(current: Selection, interval: Timeframe): Selection {
  const fits = current.range !== null && intervalFitsRange(interval, current.range);
  return { interval, range: fits ? current.range : null };
}

/**
 * Selección al abrir el gráfico: la del rango por defecto, salvo que haya un intervalo guardado
 * (y disponible) distinto: entonces se aplica como si se hubiera elegido a mano.
 */
export function initialSelection({
  defaultRange,
  savedInterval,
  intraday,
}: {
  defaultRange: RangeId;
  savedInterval?: Timeframe;
  intraday: boolean;
}): Selection {
  const base = rangeSelection(defaultRange, intraday);
  if (!savedInterval || savedInterval === base.interval) return base;
  if (!isIntervalAvailable(savedInterval, intraday)) return base;
  return selectInterval(base, savedInterval);
}

/** Petición de velas de una selección y, si el rango queda vacío, la alternativa. */
export interface CandlesRequest {
  query: CandlesQuery;
  /** Se usa si `query` devuelve 0 velas (un 1D en fin de semana): las últimas velas disponibles. */
  fallback?: CandlesQuery;
  /**
   * Qué parte de las velas de `query` es la visible. Con indicadores activos se piden velas de
   * más ANTES del rango (calentamiento) y el gráfico solo enseña desde `visible`.
   */
  visible: VisibleSpec;
  /** Lo visible si se usa `fallback`. */
  fallbackVisible?: VisibleSpec;
}

/** Inicio del rango en ISO 8601, o `undefined` si el rango no tiene `from` (Máx, últimas 500). */
export function rangeStart(selection: Selection, now: Date): string | undefined {
  const start = rangeStartMs(selection, now);
  return start === undefined ? undefined : new Date(start).toISOString();
}

/** Inicio del rango en milisegundos (ver {@link rangeStart}). */
function rangeStartMs(selection: Selection, now: Date): number | undefined {
  const { range, interval } = selection;
  if (range === null || range === 'MAX') return undefined;

  let start: number;
  if (range === 'YTD') {
    start = Date.UTC(now.getUTCFullYear(), 0, 1);
  } else {
    start = now.getTime() - rangeDays(range, interval) * DAY_SECONDS * 1000;
  }
  // Las velas diarias, semanales y mensuales empiezan a las 00:00 UTC: el `from` también.
  return isIntraday(interval) ? start : floorToDay(start);
}

const floorToDay = (ms: number): number =>
  Math.floor(ms / (DAY_SECONDS * 1000)) * DAY_SECONDS * 1000;

/**
 * Construye la petición de velas de una selección. `now` se pasa para poder probarlo. `warmup` son
 * las velas de más que necesitan los indicadores antes de la primera visible (0 sin indicadores):
 * se retrocede el `from` o se amplía el `limit`, con el máximo de la API (5000).
 */
export function buildCandlesRequest(selection: Selection, now: Date, warmup = 0): CandlesRequest {
  const { interval, range } = selection;
  if (range === null) {
    return {
      query: { interval, limit: Math.min(MAX_CANDLES, LAST_CANDLES + warmup) },
      visible: { lastCount: LAST_CANDLES },
    };
  }

  const visibleStart = rangeStartMs(selection, now);
  if (visibleStart === undefined) {
    // Máx: todo el histórico, que ya incluye cualquier calentamiento.
    return { query: { interval, limit: MAX_CANDLES }, visible: {} };
  }

  let requestStart = visibleStart - warmupSeconds(interval, warmup) * 1000;
  if (!isIntraday(interval)) requestStart = floorToDay(requestStart);
  const fallbackLimit = RANGES[range].fallbackLimit;
  return {
    query: { interval, from: new Date(requestStart).toISOString(), limit: MAX_CANDLES },
    visible: { fromSeconds: visibleStart / 1000 },
    fallback: { interval, limit: Math.min(MAX_CANDLES, fallbackLimit + warmup) },
    fallbackVisible: { lastCount: fallbackLimit },
  };
}
