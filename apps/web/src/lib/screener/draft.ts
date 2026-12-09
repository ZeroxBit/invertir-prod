import {
  SCREENER_LIST_MAX,
  SCREENER_PARAM_NAMES,
  SCREENER_RANGE_KEYS,
  SCREENER_TYPE_URL_VALUES,
  SMA_POSITION_URL_VALUES,
  SCREENER_MINE_URL_VALUE,
  getScreenerRangeField,
  parseScreenerParams,
  screenerRangeIsActive,
  type ScreenerQuery,
  type ScreenerRangeKey,
  type ScreenerType,
  type SmaPosition,
} from '@invertir/shared';
import { formatNumber } from '@/lib/format';

/** Lo que se está escribiendo en el panel de filtros, antes de pulsar «Aplicar». */
export interface FilterDraft {
  /** Acciones o ETF; vacío = los dos. */
  type: '' | ScreenerType;
  exchanges: string[];
  industries: string[];
  /** Cada extremo, como texto y en las unidades de la URL (la capitalización, en millones de USD). */
  ranges: Record<ScreenerRangeKey, { min: string; max: string }>;
  /** Precio frente a las medias; vacío = cualquiera. */
  sma50: '' | SmaPosition;
  sma200: '' | SmaPosition;
  mine: boolean;
}

/** Un borrador sin ningún filtro. */
export function emptyDraft(): FilterDraft {
  return {
    type: '',
    exchanges: [],
    industries: [],
    ranges: Object.fromEntries(
      SCREENER_RANGE_KEYS.map((key) => [key, { min: '', max: '' }]),
    ) as FilterDraft['ranges'],
    sma50: '',
    sma200: '',
    mine: false,
  };
}

/** Un extremo de la consulta (en unidades de la fila) como texto en las unidades de la URL. */
function boundText(value: number | undefined, urlFactor: number): string {
  return value === undefined ? '' : String(value / urlFactor);
}

/** El borrador que corresponde a los filtros de una consulta (la de la URL). */
export function draftFromQuery(query: ScreenerQuery): FilterDraft {
  const draft = emptyDraft();
  draft.type = query.types.length === 1 ? (query.types[0] ?? '') : '';
  draft.exchanges = [...query.exchanges];
  draft.industries = [...query.industries];
  for (const key of SCREENER_RANGE_KEYS) {
    const { urlFactor } = getScreenerRangeField(key);
    const range = query.ranges[key];
    draft.ranges[key] = {
      min: boundText(range?.min, urlFactor),
      max: boundText(range?.max, urlFactor),
    };
  }
  draft.sma50 = query.sma50 ?? '';
  draft.sma200 = query.sma200 ?? '';
  draft.mine = query.mine;
  return draft;
}

/** `true` si el borrador no filtra nada. */
export function isEmptyDraft(draft: FilterDraft): boolean {
  return (
    draft.type === '' &&
    draft.exchanges.length === 0 &&
    draft.industries.length === 0 &&
    SCREENER_RANGE_KEYS.every(
      (key) => draft.ranges[key].min === '' && draft.ranges[key].max === '',
    ) &&
    draft.sma50 === '' &&
    draft.sma200 === '' &&
    !draft.mine
  );
}

/** Un extremo de rango escrito: texto vacío es «sin límite». */
function parsedBound(text: string): number | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : Number(trimmed);
}

/** Error de un extremo del rango, o `null` si está bien (o vacío). */
function boundError(text: string, key: ScreenerRangeKey): string | null {
  const value = parsedBound(text);
  if (value === null) return null;
  const field = getScreenerRangeField(key);
  if (!Number.isFinite(value)) return 'Escribe un número.';
  if (field.integer && !Number.isInteger(value)) return 'Debe ser un número entero.';
  if (value < field.min || value > field.max) {
    return `Debe estar entre ${formatNumber(field.min)} y ${formatNumber(field.max)}.`;
  }
  return null;
}

/**
 * Errores del borrador por campo de rango, con el texto que se enseña bajo el campo. Un campo sin
 * error no aparece. Los límites son los del registro de `@invertir/shared`.
 */
export function validateDraft(draft: FilterDraft): Partial<Record<ScreenerRangeKey, string>> {
  const errors: Partial<Record<ScreenerRangeKey, string>> = {};
  for (const key of SCREENER_RANGE_KEYS) {
    const { min, max } = draft.ranges[key];
    const error = boundError(min, key) ?? boundError(max, key);
    if (error) {
      errors[key] = error;
      continue;
    }
    const low = parsedBound(min);
    const high = parsedBound(max);
    if (low !== null && high !== null && low > high) {
      errors[key] = 'El mínimo no puede ser mayor que el máximo.';
    }
  }
  return errors;
}

/**
 * La consulta que sale de un borrador: los filtros del borrador con el orden y la vista de `base`
 * (cambiar filtros no cambia cómo se ve la tabla). La conversión de unidades y la limpieza son las del
 * analizador de `@invertir/shared`: el borrador se escribe como parámetros de URL y se analiza.
 */
export function draftToQuery(draft: FilterDraft, base: ScreenerQuery): ScreenerQuery {
  const params = new URLSearchParams();
  if (draft.type !== '')
    params.append(SCREENER_PARAM_NAMES.type, SCREENER_TYPE_URL_VALUES[draft.type]);
  for (const value of draft.exchanges) params.append(SCREENER_PARAM_NAMES.exchange, value);
  for (const value of draft.industries) params.append(SCREENER_PARAM_NAMES.industry, value);
  for (const key of SCREENER_RANGE_KEYS) {
    const { param } = getScreenerRangeField(key);
    const { min, max } = draft.ranges[key];
    if (min.trim() !== '') params.append(`${param}_min`, min.trim());
    if (max.trim() !== '') params.append(`${param}_max`, max.trim());
  }
  if (draft.sma50 !== '')
    params.append(SCREENER_PARAM_NAMES.sma50, SMA_POSITION_URL_VALUES[draft.sma50]);
  if (draft.sma200 !== '')
    params.append(SCREENER_PARAM_NAMES.sma200, SMA_POSITION_URL_VALUES[draft.sma200]);
  if (draft.mine) params.append(SCREENER_PARAM_NAMES.mine, SCREENER_MINE_URL_VALUE);

  const { query } = parseScreenerParams(params);
  return { ...query, sort: base.sort, view: base.view };
}

/** Cuántos filtros hay activos en una consulta (cada grupo del panel cuenta como uno). */
export function activeFilterCount(query: ScreenerQuery): number {
  const ranges = SCREENER_RANGE_KEYS.filter((key) => screenerRangeIsActive(query, key)).length;
  return (
    (query.types.length > 0 ? 1 : 0) +
    (query.exchanges.length > 0 ? 1 : 0) +
    (query.industries.length > 0 ? 1 : 0) +
    ranges +
    (query.sma50 !== undefined ? 1 : 0) +
    (query.sma200 !== undefined ? 1 : 0) +
    (query.mine ? 1 : 0)
  );
}

/** Máximo de bolsas o industrias que admite un filtro. */
export const LIST_MAX = SCREENER_LIST_MAX;
