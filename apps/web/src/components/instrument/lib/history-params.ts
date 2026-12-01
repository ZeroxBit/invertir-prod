import { symbolToSlug, type Timeframe } from '@invertir/shared';
import { MIN_DATE, parseIsoDate, subtractMonths } from './dates';

/** Intervalos de la tabla de históricos (velas diarias, semanales y mensuales). */
export const HISTORY_INTERVALS = ['1d', '1w', '1M'] as const satisfies readonly Timeframe[];

export type HistoryInterval = (typeof HISTORY_INTERVALS)[number];

/** Texto de cada intervalo en la interfaz. */
export const HISTORY_INTERVAL_LABELS: Readonly<Record<HistoryInterval, string>> = {
  '1d': 'Diario',
  '1w': 'Semanal',
  '1M': 'Mensual',
};

/** Palabra del intervalo en el nombre del CSV. */
export const HISTORY_INTERVAL_FILE_WORDS: Readonly<Record<HistoryInterval, string>> = {
  '1d': 'diario',
  '1w': 'semanal',
  '1M': 'mensual',
};

/** Filas por página de la tabla. */
export const PAGE_SIZE = 50;

/** Meses del periodo por defecto (3M). */
export const DEFAULT_MONTHS = 3;

/** Atajos de periodo: terminan hoy y empiezan hace `months` meses (`MAX`: desde el principio). */
export const HISTORY_SHORTCUTS = [
  { id: '1M', label: '1M', months: 1 },
  { id: '3M', label: '3M', months: 3 },
  { id: '1A', label: '1A', months: 12 },
  { id: '5A', label: '5A', months: 60 },
  { id: 'MAX', label: 'Máx', months: null },
] as const;

export type HistoryShortcutId = (typeof HISTORY_SHORTCUTS)[number]['id'];

/** Estado de la página de históricos, ya validado. Es lo que viaja en la URL. */
export interface HistoryParams {
  interval: HistoryInterval;
  /** Primer día del periodo (`YYYY-MM-DD`). */
  from: string;
  /** Último día del periodo, inclusive (`YYYY-MM-DD`). */
  to: string;
  /** Página de la tabla, desde 1. */
  page: number;
}

/** Resultado de {@link parseHistoryParams}: los parámetros y si hubo que descartar alguno. */
export interface ParsedHistoryParams extends HistoryParams {
  /** `true` si algún parámetro de la URL no era válido y se usó el valor por defecto. */
  invalid: boolean;
}

/** `searchParams` de Next: cada clave es un texto, una lista (clave repetida) o nada. */
export type RawSearchParams = Readonly<Record<string, string | string[] | undefined>>;

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

const isHistoryInterval = (value: unknown): value is HistoryInterval =>
  (HISTORY_INTERVALS as readonly unknown[]).includes(value);

/**
 * Valida los `searchParams` de la página de históricos. Nunca falla: lo que falte o no sea válido
 * toma su valor por defecto (diario, últimos 3 meses hasta hoy, página 1) y se marca `invalid` si
 * el parámetro venía en la URL.
 *
 * - `interval`: `1d`, `1w` o `1M`.
 * - `from` y `to`: fechas reales `YYYY-MM-DD`. Sin `to`, hoy; sin `from`, 3 meses antes de `to`. Un
 *   `from` posterior a `to` se descarta (se vuelve al periodo por defecto).
 * - `page`: entero desde 1.
 *
 * `today` es la fecha de hoy en UTC (`YYYY-MM-DD`); se pasa para poder probarlo.
 */
export function parseHistoryParams(raw: RawSearchParams, today: string): ParsedHistoryParams {
  let invalid = false;
  const read = (key: string): string | undefined => {
    const value = first(raw[key]);
    return value === undefined || value === '' ? undefined : value;
  };

  const intervalText = read('interval');
  const interval: HistoryInterval = isHistoryInterval(intervalText) ? intervalText : '1d';
  if (intervalText !== undefined && !isHistoryInterval(intervalText)) invalid = true;

  const fromText = read('from');
  const toText = read('to');
  const fromValid = fromText !== undefined && parseIsoDate(fromText) !== null;
  const toValid = toText !== undefined && parseIsoDate(toText) !== null;
  if ((fromText !== undefined && !fromValid) || (toText !== undefined && !toValid)) invalid = true;

  let to = toValid ? toText : today;
  let from = fromValid ? fromText : subtractMonths(to, DEFAULT_MONTHS);
  if (from > to) {
    invalid = true;
    to = today;
    from = subtractMonths(today, DEFAULT_MONTHS);
  }

  const pageText = read('page');
  let page = 1;
  if (pageText !== undefined) {
    if (/^[1-9]\d{0,6}$/.test(pageText)) page = Number(pageText);
    else invalid = true;
  }

  return { interval, from, to, page, invalid };
}

/** Periodo `[from, to]` de un atajo, que termina en `today`. */
export function shortcutPeriod(id: HistoryShortcutId, today: string): { from: string; to: string } {
  const shortcut = HISTORY_SHORTCUTS.find((item) => item.id === id);
  const months = shortcut?.months ?? null;
  return { from: months === null ? MIN_DATE : subtractMonths(today, months), to: today };
}

/** El atajo cuyo periodo coincide con el de `params`, o `null` si ninguno. */
export function activeShortcut(
  params: Pick<HistoryParams, 'from' | 'to'>,
  today: string,
): HistoryShortcutId | null {
  for (const { id } of HISTORY_SHORTCUTS) {
    const period = shortcutPeriod(id, today);
    if (period.from === params.from && period.to === params.to) return id;
  }
  return null;
}

/**
 * Ruta de la página de históricos con su estado en la URL. Siempre lleva `interval`, `from` y `to`
 * (así el enlace es compartible y no depende del día en que se abra); `page` solo si no es la 1.
 */
export function historyHref(symbol: string, params: HistoryParams): string {
  const query = new URLSearchParams({
    interval: params.interval,
    from: params.from,
    to: params.to,
  });
  if (params.page > 1) query.set('page', String(params.page));
  return `/instrumento/${symbolToSlug(symbol)}/historicos?${query}`;
}
