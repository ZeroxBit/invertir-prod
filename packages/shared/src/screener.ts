/**
 * Contratos del filtro de acciones (Fase 6C): los campos que se pueden filtrar y ordenar, la
 * consulta, las filas y la respuesta de `GET /screener`, los filtros guardados y un ÚNICO analizador
 * de parámetros de URL que comparten la web y la API.
 *
 * El universo son las acciones y los ETF con datos. Las filas se calculan en la API al pedir (no hay
 * nada precalculado).
 *
 * Unidades, para no confundirse:
 * - Los PORCENTAJES van siempre en porcentaje, tanto en los filtros como en las filas: `2.5` es un
 *   2,5 %, no `0.025`.
 * - La capitalización va en USD en la fila y en la consulta ({@link ScreenerQuery}), pero en MILLONES
 *   de USD en la URL: `cap_min=10000` son 10 mil millones de USD. El analizador y el serializador
 *   convierten; quien use {@link ScreenerQuery} siempre trabaja en USD.
 * - El precio va en la moneda de la fila (`currency`), y por eso no hay filtro de precio.
 * - Las fechas y horas van como instantes ISO 8601 (los precios) o como instantes de un día.
 *
 * Los parámetros de la URL están en español (`tipo`, `bolsa`, `cap_min`...); los nombres de los
 * campos de las filas, en inglés. {@link SCREENER_FIELDS} es la fuente de verdad de la relación
 * entre ambos, y de sus etiquetas, unidades y límites.
 */

import type { InstrumentType } from './market';

// ---------------------------------------------------------------------------------------------
// Constantes
// ---------------------------------------------------------------------------------------------

/** Filas que devuelve como máximo `GET /screener` (si hay más, la respuesta va `truncated`). */
export const SCREENER_MAX_ROWS = 500;

/** Filtros guardados que se pueden tener como máximo. */
export const SAVED_SCREENS_MAX = 20;

/** Longitud máxima del nombre de un filtro guardado, en caracteres. */
export const SAVED_SCREEN_NAME_MAX = 60;

/** Valores que puede llevar como máximo la lista de bolsas o la de industrias de un filtro. */
export const SCREENER_LIST_MAX = 20;

/** Longitud máxima de los parámetros guardados de un filtro (cadena de consulta), en caracteres. */
export const SCREENER_PARAMS_MAX_LENGTH = 2000;

/** Longitud máxima de cada valor de una lista (una bolsa o una industria), en caracteres. */
export const SCREENER_LIST_VALUE_MAX_LENGTH = 100;

// ---------------------------------------------------------------------------------------------
// Tipos simples
// ---------------------------------------------------------------------------------------------

/** Tipos de instrumento del universo del filtro: acciones y ETF. */
export const SCREENER_TYPES = ['stock', 'etf'] as const satisfies readonly InstrumentType[];

/** Tipo de instrumento del filtro: acción (`stock`) o ETF (`etf`). En la URL: `tipo=accion|etf`. */
export type ScreenerType = (typeof SCREENER_TYPES)[number];

/** Valor de `tipo` en la URL para cada tipo. */
export const SCREENER_TYPE_URL_VALUES: Record<ScreenerType, string> = {
  stock: 'accion',
  etf: 'etf',
};

/** Posiciones del precio frente a una media móvil. */
export const SMA_POSITIONS = ['above', 'below'] as const;

/**
 * Posición del precio frente a una media: por encima (`above`) o por debajo (`below`). En la URL:
 * `sma50=encima|debajo` y `sma200=encima|debajo`.
 */
export type SmaPosition = (typeof SMA_POSITIONS)[number];

/** Valor de `sma50` y `sma200` en la URL para cada posición. */
export const SMA_POSITION_URL_VALUES: Record<SmaPosition, string> = {
  above: 'encima',
  below: 'debajo',
};

/** Vistas (pestañas) de la tabla del filtro. */
export const SCREENER_VIEWS = ['resumen', 'fundamentales', 'tecnico', 'rendimiento'] as const;

/**
 * Vista de la tabla. Solo la usa la web para decidir las columnas: la API acepta el parámetro
 * `vista` y lo ignora.
 */
export type ScreenerView = (typeof SCREENER_VIEWS)[number];

/** Vista por defecto; como es la de por defecto, no se escribe en la URL. */
export const SCREENER_DEFAULT_VIEW = 'resumen' satisfies ScreenerView;

/** Dirección del orden. */
export type ScreenerSortDirection = 'asc' | 'desc';

/** Nombres de los parámetros de la URL que no son campos de rango (los de rango van en {@link SCREENER_FIELDS}). */
export const SCREENER_PARAM_NAMES = {
  /** Tipos: `tipo=accion&tipo=etf` (parámetro repetido). */
  type: 'tipo',
  /** Bolsas: `bolsa=NYSE&bolsa=NASDAQ` (parámetro repetido). */
  exchange: 'bolsa',
  /** Industrias: `industria=A&industria=B` (parámetro repetido, porque hay industrias con comas). */
  industry: 'industria',
  /** Precio frente a la media de 50 sesiones: `sma50=encima|debajo`. */
  sma50: 'sma50',
  /** Precio frente a la media de 200 sesiones: `sma200=encima|debajo`. */
  sma200: 'sma200',
  /** Solo mis valores (favoritos y posiciones abiertas): `ver=mios`. */
  mine: 'ver',
  /** Campo por el que se ordena: `orden=<param de un campo>`. */
  sort: 'orden',
  /** Dirección del orden: `dir=asc|desc`. */
  dir: 'dir',
  /** Vista de la tabla: `vista=resumen|fundamentales|tecnico|rendimiento`. */
  view: 'vista',
} as const;

/** Valor de `ver` que activa «Mis valores». */
export const SCREENER_MINE_URL_VALUE = 'mios';

// ---------------------------------------------------------------------------------------------
// Registro de campos
// ---------------------------------------------------------------------------------------------

/** Campos con filtro de rango (`<param>_min` y `<param>_max`); también se pueden ordenar. */
export const SCREENER_RANGE_KEYS = [
  'marketCap',
  'pe',
  'dividendYield',
  'changePercent',
  'rsi',
  'volume',
  'perf1m',
  'perf3m',
  'perf1y',
  'distanceFromHigh',
] as const;

/** Campo con filtro de rango. */
export type ScreenerRangeKey = (typeof SCREENER_RANGE_KEYS)[number];

/** Campos que solo se pueden ordenar (sin filtro de rango). */
export const SCREENER_SORT_ONLY_KEYS = ['symbol', 'name', 'price'] as const;

/** Campos de una fila por los que se puede ordenar y que no tienen filtro de rango. */
export type ScreenerSortOnlyKey = (typeof SCREENER_SORT_ONLY_KEYS)[number];

/** Campo de una fila por el que se puede ordenar (los de rango y los solo ordenables). */
export type ScreenerSortKey = ScreenerRangeKey | ScreenerSortOnlyKey;

/**
 * Unidad de un campo:
 * - `text`: texto.
 * - `usd`: dólares (la capitalización; en la URL, millones de dólares).
 * - `price`: importe en la moneda de la fila (`currency`).
 * - `percent`: porcentaje (`2.5` es 2,5 %).
 * - `number`: número sin unidad (el P/E, el RSI).
 * - `count`: cantidad entera (el volumen, en acciones).
 */
export type ScreenerUnit = 'text' | 'usd' | 'price' | 'percent' | 'number' | 'count';

/** Parte común de la definición de un campo. */
interface ScreenerFieldBase {
  /** Nombre del campo en {@link ScreenerRow} (inglés). */
  key: ScreenerSortKey;
  /** Nombre del campo en la URL (español): `<param>_min`, `<param>_max` y `orden=<param>`. */
  param: string;
  /** Etiqueta en español para la web (cabeceras, filtros, selector de orden). */
  label: string;
  /** Unidad del valor en la FILA. */
  unit: ScreenerUnit;
  /** `true` si se puede ordenar por el campo (todos). */
  sortable: boolean;
  /** Dirección en la que se ordena si la URL no dice `dir`: el texto, de la A a la Z; lo demás, de mayor a menor. */
  defaultDirection: ScreenerSortDirection;
}

/** Campo con filtro de rango. Los límites van en las unidades de la URL. */
export interface ScreenerRangeField extends ScreenerFieldBase {
  key: ScreenerRangeKey;
  filterable: true;
  /** Valor mínimo admitido en `<param>_min` y `<param>_max`, en las unidades de la URL. */
  min: number;
  /** Valor máximo admitido en `<param>_min` y `<param>_max`, en las unidades de la URL. */
  max: number;
  /** `true` si el valor debe ser un entero (el volumen). */
  integer: boolean;
  /**
   * Cuántas unidades de la FILA vale una unidad de la URL: 1 en casi todos y 1 000 000 en la
   * capitalización (la URL va en millones de USD y la fila, en USD).
   */
  urlFactor: number;
  /** Etiqueta de la unidad en la URL, para el campo de la web (por ejemplo, `M USD`); vacía si no hay. */
  urlUnitLabel: string;
}

/** Campo que solo se puede ordenar. */
export interface ScreenerSortOnlyField extends ScreenerFieldBase {
  key: ScreenerSortOnlyKey;
  filterable: false;
}

/** Definición de un campo del filtro. */
export type ScreenerField = ScreenerRangeField | ScreenerSortOnlyField;

/**
 * Registro ÚNICO de los campos del filtro, en el orden en que se ofrecen: primero los de rango y
 * luego los solo ordenables. Es la fuente de verdad del analizador, el serializador, la API y las
 * etiquetas de la web.
 *
 * Los límites de los campos de rango ({@link ScreenerRangeField.min} y
 * {@link ScreenerRangeField.max}) van en las unidades de la URL y los valores fuera de ellos son
 * errores. Son anchos a propósito: solo descartan lo imposible o lo absurdo.
 */
export const SCREENER_FIELDS: readonly ScreenerField[] = [
  {
    key: 'marketCap',
    param: 'cap',
    label: 'Capitalización',
    unit: 'usd',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: 0,
    max: 100_000_000,
    integer: false,
    urlFactor: 1_000_000,
    urlUnitLabel: 'M USD',
  },
  {
    key: 'pe',
    param: 'pe',
    label: 'P/E',
    unit: 'number',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: 0,
    max: 10_000,
    integer: false,
    urlFactor: 1,
    urlUnitLabel: '',
  },
  {
    key: 'dividendYield',
    param: 'div',
    label: 'Rend. por dividendo',
    unit: 'percent',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: 0,
    max: 100,
    integer: false,
    urlFactor: 1,
    urlUnitLabel: '%',
  },
  {
    key: 'changePercent',
    param: 'cambio',
    label: 'Cambio % del día',
    unit: 'percent',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: -100,
    max: 10_000,
    integer: false,
    urlFactor: 1,
    urlUnitLabel: '%',
  },
  {
    key: 'rsi',
    param: 'rsi',
    label: 'RSI (14)',
    unit: 'number',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: 0,
    max: 100,
    integer: false,
    urlFactor: 1,
    urlUnitLabel: '',
  },
  {
    key: 'volume',
    param: 'vol',
    label: 'Volumen',
    unit: 'count',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: 0,
    max: 1_000_000_000_000,
    integer: true,
    urlFactor: 1,
    urlUnitLabel: 'acciones',
  },
  {
    key: 'perf1m',
    param: 'r1m',
    label: '1 mes',
    unit: 'percent',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: -100,
    max: 100_000,
    integer: false,
    urlFactor: 1,
    urlUnitLabel: '%',
  },
  {
    key: 'perf3m',
    param: 'r3m',
    label: '3 meses',
    unit: 'percent',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: -100,
    max: 100_000,
    integer: false,
    urlFactor: 1,
    urlUnitLabel: '%',
  },
  {
    key: 'perf1y',
    param: 'r1a',
    label: '1 año',
    unit: 'percent',
    filterable: true,
    sortable: true,
    defaultDirection: 'desc',
    min: -100,
    max: 100_000,
    integer: false,
    urlFactor: 1,
    urlUnitLabel: '%',
  },
  {
    key: 'distanceFromHigh',
    param: 'maximo',
    label: 'Desde el máximo de 52 semanas',
    unit: 'percent',
    filterable: true,
    sortable: true,
    // Siempre es 0 o negativo: de mayor a menor, primero los que están en el máximo.
    defaultDirection: 'desc',
    // Siempre entre -100 (el precio a cero) y 0 (en el máximo): «cerca de máximos» es `maximo_min=-5`.
    min: -100,
    max: 0,
    integer: false,
    urlFactor: 1,
    urlUnitLabel: '%',
  },
  {
    key: 'symbol',
    param: 'simbolo',
    label: 'Símbolo',
    unit: 'text',
    filterable: false,
    sortable: true,
    defaultDirection: 'asc',
  },
  {
    key: 'name',
    param: 'nombre',
    label: 'Nombre',
    unit: 'text',
    filterable: false,
    sortable: true,
    defaultDirection: 'asc',
  },
  {
    key: 'price',
    param: 'precio',
    label: 'Precio',
    unit: 'price',
    filterable: false,
    sortable: true,
    defaultDirection: 'desc',
  },
];

const FIELD_BY_KEY = new Map<ScreenerSortKey, ScreenerField>(
  SCREENER_FIELDS.map((field) => [field.key, field]),
);

const FIELD_BY_PARAM = new Map<string, ScreenerField>(
  SCREENER_FIELDS.map((field) => [field.param, field]),
);

/** Definición de un campo por su clave. */
export function getScreenerField(key: ScreenerSortKey): ScreenerField {
  const field = FIELD_BY_KEY.get(key);
  if (!field) throw new Error(`Campo del filtro desconocido: "${key}"`);
  return field;
}

/** Definición de un campo de rango por su clave. */
export function getScreenerRangeField(key: ScreenerRangeKey): ScreenerRangeField {
  const field = getScreenerField(key);
  if (!field.filterable) throw new Error(`El campo "${key}" no tiene filtro de rango`);
  return field;
}

// ---------------------------------------------------------------------------------------------
// Consulta, filas y respuesta
// ---------------------------------------------------------------------------------------------

/** Rango de un campo, con los extremos incluidos. Cualquiera de los dos puede faltar. */
export interface ScreenerRange {
  /** Mínimo (inclusive), en las unidades de la FILA (la capitalización, en USD). */
  min?: number;
  /** Máximo (inclusive), en las unidades de la FILA (la capitalización, en USD). */
  max?: number;
}

/** Orden de la tabla. */
export interface ScreenerSort {
  /** Campo por el que se ordena. */
  field: ScreenerSortKey;
  /** Dirección. Los vacíos (`null`) van siempre al final, sea cual sea. */
  dir: ScreenerSortDirection;
}

/**
 * Consulta del filtro: lo que dice la URL, ya analizado. Por defecto no hay filtros y se ordena por
 * capitalización de mayor a menor ({@link defaultScreenerQuery}).
 *
 * Todos los filtros se combinan con Y. Un valor al que le falta el dato de un filtro activo queda
 * fuera (ver {@link activeScreenerKeys}).
 */
export interface ScreenerQuery {
  /** Tipos admitidos. Vacío (o los dos) = acciones y ETF. */
  types: ScreenerType[];
  /** Bolsas admitidas (`Instrument.exchange`, tal cual). Vacío = todas. Como mucho {@link SCREENER_LIST_MAX}. */
  exchanges: string[];
  /** Industrias admitidas (`company_profiles.industry`, tal cual). Vacío = todas. Como mucho {@link SCREENER_LIST_MAX}. */
  industries: string[];
  /**
   * Rangos activos. Solo aparecen los campos que tienen algún extremo. Las unidades son las de la
   * FILA: la capitalización, en USD (la URL va en millones); los porcentajes, en porcentaje.
   */
  ranges: Partial<Record<ScreenerRangeKey, ScreenerRange>>;
  /** Solo los valores cuyo precio está por encima o por debajo de la media de 50 sesiones. */
  sma50?: SmaPosition;
  /** Solo los valores cuyo precio está por encima o por debajo de la media de 200 sesiones. */
  sma200?: SmaPosition;
  /** `true` para ver solo «mis valores»: favoritos y posiciones abiertas. */
  mine: boolean;
  /** Orden de las filas. */
  sort: ScreenerSort;
  /** Vista de la tabla (solo la web); `undefined` es {@link SCREENER_DEFAULT_VIEW}. */
  view?: ScreenerView;
}

/** Un valor (acción o ETF) del filtro, con todos los datos que muestran las vistas. */
export interface ScreenerRow {
  /** Símbolo (por ejemplo, `AAPL`). */
  symbol: string;
  /** Nombre del instrumento. */
  name: string;
  /** Acción o ETF. */
  type: ScreenerType;
  /** Bolsa del instrumento (`Instrument.exchange`). */
  exchange: string;
  /** Moneda en que cotiza (`USD`, `GBP`, `GBX`, `EUR`...). Es la de `price`. */
  currency: string;
  /** Último precio, en la moneda `currency`; `null` si no hay cotización. */
  price: number | null;
  /** Cambio del día, en PORCENTAJE (`2.5` es +2,5 %); `null` si no hay dato. */
  changePercent: number | null;
  /** Volumen del día, en acciones; `null` si no hay dato. */
  volume: number | null;
  /** Hora del dato de precio, instante ISO 8601; `null` si no hay cotización. */
  quotedAt: string | null;
  /** `true` si el dato es de una sesión anterior a la más reciente de la respuesta ({@link ScreenerResponse.pricesAsOf}). */
  stale: boolean;
  /**
   * `true` si el valor solo tiene cierre diario (sin cotización durante la sesión): los ETF UCITS de
   * Londres. Es `!supportsIntraday(symbol)`, el mismo criterio que la ficha (`intraday: false`).
   */
  dailyOnly: boolean;
  /** Capitalización de mercado, en USD (no en millones); `null` si no hay dato (solo acciones de EE.UU.). */
  marketCap: number | null;
  /** Precio / beneficio; `null` si no hay beneficio positivo o no hay datos. */
  pe: number | null;
  /** Rendimiento por dividendo, en PORCENTAJE (`2.5` es 2,5 %); `null` si no hay dato. */
  dividendYield: number | null;
  /** Industria (la de Finnhub); `null` si no hay perfil. */
  industry: string | null;
  /** RSI de 14 sesiones, de 0 a 100; `null` si no hay velas suficientes. */
  rsi: number | null;
  /** Media móvil simple de 50 sesiones, en la moneda `currency`; `null` si no hay velas suficientes. */
  sma50: number | null;
  /** Media móvil simple de 200 sesiones, en la moneda `currency`; `null` si no hay velas suficientes. */
  sma200: number | null;
  /** `true` si el precio está por encima de la media de 50 sesiones; `null` si no hay media. */
  aboveSma50: boolean | null;
  /** `true` si el precio está por encima de la media de 200 sesiones; `null` si no hay media. */
  aboveSma200: boolean | null;
  /** Máximo de las últimas 52 semanas, en la moneda `currency`; `null` si no hay velas. */
  high52w: number | null;
  /** Mínimo de las últimas 52 semanas, en la moneda `currency`; `null` si no hay velas. */
  low52w: number | null;
  /** Distancia del precio al máximo de 52 semanas, en PORCENTAJE y siempre 0 o negativa (`-12.5` es un 12,5 % por debajo); `null` si no hay dato. */
  distanceFromHigh: number | null;
  /** Rendimiento a 1 mes, en PORCENTAJE; `null` si no hay historia suficiente. */
  perf1m: number | null;
  /** Rendimiento a 3 meses, en PORCENTAJE; `null` si no hay historia suficiente. */
  perf3m: number | null;
  /** Rendimiento a 1 año, en PORCENTAJE; `null` si no hay historia suficiente. */
  perf1y: number | null;
  /** Hasta 30 cierres diarios, del más antiguo al más reciente, en la moneda `currency`. */
  sparkline: number[];
  /** `true` si es un favorito o tiene una posición abierta. */
  mine: boolean;
}

/** Respuesta de `GET /screener`. */
export interface ScreenerResponse {
  /** Filas ya filtradas y ordenadas, como mucho {@link SCREENER_MAX_ROWS}. */
  rows: ScreenerRow[];
  /** `true` si había más filas que {@link SCREENER_MAX_ROWS} y se han recortado las últimas. */
  truncated: boolean;
  /** Valores del universo con datos, antes de filtrar. */
  universe: number;
  /** Valores que cumplen todos los filtros (antes de recortar a {@link SCREENER_MAX_ROWS}). */
  matched: number;
  /** Valores que quedaron fuera SOLO porque les falta el dato de algún filtro activo. */
  missingData: number;
  /** Valores distintos del universo (no de las filas filtradas), ordenados, para los selectores. */
  options: {
    /** Bolsas distintas. */
    exchanges: string[];
    /** Industrias distintas. */
    industries: string[];
  };
  /** Hora de la cotización más reciente (el mayor `quotedAt`), instante ISO 8601; `null` si no hay ninguna. */
  pricesAsOf: string | null;
}

/** Un filtro guardado con nombre. */
export interface SavedScreen {
  /** Identificador. */
  id: number;
  /** Nombre, de 1 a {@link SAVED_SCREEN_NAME_MAX} caracteres, sin espacios al principio ni al final; único sin distinguir mayúsculas. */
  name: string;
  /**
   * Parámetros del filtro como cadena de consulta canónica, sin «?» (la de
   * {@link serializeScreenerParams}). Puede ser vacía (el filtro por defecto). Como mucho
   * {@link SCREENER_PARAMS_MAX_LENGTH} caracteres.
   */
  params: string;
  /** Cuándo se guardó, instante ISO 8601. */
  createdAt: string;
  /** Cuándo se modificó por última vez, instante ISO 8601. */
  updatedAt: string;
}

/** Datos para crear (o reemplazar) un filtro guardado. */
export interface SavedScreenInput {
  /** Nombre (ver {@link SavedScreen.name}). */
  name: string;
  /** Parámetros del filtro (ver {@link SavedScreen.params}). */
  params: string;
}

// ---------------------------------------------------------------------------------------------
// Consulta por defecto, filtros activos y orden
// ---------------------------------------------------------------------------------------------

/** Campo por el que se ordena si no se dice otro. */
const DEFAULT_SORT: ScreenerSort = { field: 'marketCap', dir: 'desc' };

/** Consulta por defecto: sin filtros y ordenada por capitalización, de mayor a menor. */
export function defaultScreenerQuery(): ScreenerQuery {
  return {
    types: [],
    exchanges: [],
    industries: [],
    ranges: {},
    mine: false,
    sort: { ...DEFAULT_SORT },
  };
}

/**
 * Filtros que exigen un dato de la fila: los de rango, las medias (`sma50`, `sma200`, que exigen
 * `aboveSma50` y `aboveSma200`) y la industria (`industry`).
 */
export type ScreenerFilterKey = ScreenerRangeKey | 'sma50' | 'sma200' | 'industry';

/** `true` si el campo de rango tiene algún extremo en la consulta. */
export function screenerRangeIsActive(query: ScreenerQuery, key: ScreenerRangeKey): boolean {
  const range = query.ranges[key];
  return range !== undefined && (range.min !== undefined || range.max !== undefined);
}

/**
 * Filtros activos que exigen un dato de la fila, en el orden de {@link SCREENER_FIELDS} y luego
 * `sma50`, `sma200` e `industry`. Un valor al que le falta alguno de esos datos queda fuera de la
 * respuesta y cuenta en {@link ScreenerResponse.missingData} si ese era el único motivo. El tipo, la
 * bolsa y «Mis valores» no están: son datos que toda fila tiene.
 */
export function activeScreenerKeys(query: ScreenerQuery): ScreenerFilterKey[] {
  const keys: ScreenerFilterKey[] = SCREENER_RANGE_KEYS.filter((key) =>
    screenerRangeIsActive(query, key),
  );
  if (query.sma50 !== undefined) keys.push('sma50');
  if (query.sma200 !== undefined) keys.push('sma200');
  if (query.industries.length > 0) keys.push('industry');
  return keys;
}

/** Texto sin distinguir mayúsculas y, si empatan, distinguiéndolas, para que el orden sea estable. */
function compareText(a: string, b: string): number {
  const lowerA = a.toLowerCase();
  const lowerB = b.toLowerCase();
  if (lowerA !== lowerB) return lowerA < lowerB ? -1 : 1;
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Un valor ausente: `null` o un número que no es finito. */
function isMissing(value: string | number | null): boolean {
  return value === null || (typeof value === 'number' && !Number.isFinite(value));
}

/** Lo que usa {@link compareScreenerRows} de cada fila. */
export type ScreenerSortableRow = Pick<ScreenerRow, ScreenerSortKey>;

/**
 * Función de orden de las filas (para `Array.prototype.sort`) por el campo y la dirección de
 * `sort`. Los valores vacíos (`null`, o un número que no es finito) van SIEMPRE al final, sea la
 * dirección ascendente o descendente. El texto se compara sin distinguir mayúsculas. Si empatan, por
 * símbolo, siempre de la A a la Z.
 */
export function compareScreenerRows(
  a: ScreenerSortableRow,
  b: ScreenerSortableRow,
  sort: ScreenerSort,
): number {
  const valueA: string | number | null = a[sort.field];
  const valueB: string | number | null = b[sort.field];
  const missingA = isMissing(valueA);
  const missingB = isMissing(valueB);

  if (missingA !== missingB) return missingA ? 1 : -1;
  if (!missingA && !missingB) {
    let order = 0;
    if (typeof valueA === 'string' && typeof valueB === 'string') {
      order = compareText(valueA, valueB);
    } else if (typeof valueA === 'number' && typeof valueB === 'number') {
      order = valueA < valueB ? -1 : valueA > valueB ? 1 : 0;
    }
    if (order !== 0) return sort.dir === 'asc' ? order : -order;
  }
  return compareText(a.symbol, b.symbol);
}

// ---------------------------------------------------------------------------------------------
// Analizador de parámetros de URL
// ---------------------------------------------------------------------------------------------

/** Entrada del analizador: parámetros de una URL o el objeto de consulta de un servidor web. */
export type ScreenerParamsInput = URLSearchParams | Record<string, string | string[] | undefined>;

/** Resultado de {@link parseScreenerParams}. */
export interface ParsedScreenerParams {
  /** Consulta con todo lo válido; lo inválido se ha ignorado. */
  query: ScreenerQuery;
  /** Un error en español por cada valor ignorado, que dice qué parámetro y por qué. */
  errors: string[];
}

/** Número decimal: signo opcional, parte entera y/o decimal y exponente opcional. Ni `Infinity`, ni hexadecimales, ni vacío. */
const NUMBER_PATTERN = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Un número sin `-0` (que se escribiría `0` y no daría ida y vuelta exacta). */
function noNegativeZero(value: number): number {
  return value + 0;
}

/** Agrupa los parámetros por nombre, en el orden en que aparecen, y avisa de los valores que no son texto. */
function collectParams(input: ScreenerParamsInput, errors: string[]): Map<string, string[]> {
  const params = new Map<string, string[]>();
  const add = (name: string, value: string) => {
    const values = params.get(name);
    if (values) values.push(value);
    else params.set(name, [value]);
  };

  if (input instanceof URLSearchParams) {
    for (const [name, value] of input) add(name, value);
    return params;
  }

  for (const [name, raw] of Object.entries(input)) {
    if (raw === undefined) continue;
    if (typeof raw === 'string') {
      add(name, raw);
    } else if (Array.isArray(raw) && raw.every((value) => typeof value === 'string')) {
      for (const value of raw) add(name, value);
    } else {
      errors.push(`«${name}»: el valor no es texto.`);
    }
  }
  return params;
}

/** Nombres de todos los parámetros que se conocen. */
const KNOWN_PARAMS: ReadonlySet<string> = new Set([
  ...Object.values(SCREENER_PARAM_NAMES),
  ...SCREENER_FIELDS.flatMap((field) =>
    field.filterable ? [`${field.param}_min`, `${field.param}_max`] : [],
  ),
]);

/** Valor único de un parámetro: `undefined` si no está o si se repite (y entonces añade el error). */
function singleValue(
  params: Map<string, string[]>,
  name: string,
  errors: string[],
): string | undefined {
  const values = params.get(name);
  if (values === undefined) return undefined;
  if (values.length > 1) {
    errors.push(`«${name}»: se repite ${values.length} veces y solo admite un valor.`);
    return undefined;
  }
  return values[0]!.trim();
}

/** Valor de un parámetro de valores fijos: `undefined` si no está, se repite o no es uno de los admitidos. */
function enumValue<T extends string>(
  params: Map<string, string[]>,
  name: string,
  allowed: Readonly<Record<string, T>>,
  errors: string[],
): T | undefined {
  const value = singleValue(params, name, errors);
  if (value === undefined) return undefined;
  if (Object.hasOwn(allowed, value)) return allowed[value];
  errors.push(
    `«${name}»: «${value}» no es válido; los valores son ${describeValues(Object.keys(allowed))}.`,
  );
  return undefined;
}

function describeValues(values: readonly string[]): string {
  return values.map((value) => `«${value}»`).join(', ');
}

/** Lista de valores de un parámetro repetido: recortada, sin vacíos ni repetidos, y en orden alfabético. */
function listValues(
  params: Map<string, string[]>,
  name: string,
  errors: string[],
): string[] | undefined {
  const raw = params.get(name);
  if (raw === undefined) return undefined;

  const seen = new Set<string>();
  for (const item of raw) {
    const value = item.trim();
    if (value === '') {
      errors.push(`«${name}»: hay un valor vacío.`);
    } else if (value.length > SCREENER_LIST_VALUE_MAX_LENGTH) {
      errors.push(
        `«${name}»: un valor tiene ${value.length} caracteres y el máximo es ${SCREENER_LIST_VALUE_MAX_LENGTH}.`,
      );
    } else {
      seen.add(value);
    }
  }
  return [...seen];
}

/** Ordena y quita repetidos de una lista de texto (orden de los puntos de código, estable en todas partes). */
function canonicalList(values: readonly string[]): string[] {
  const unique = [...new Set(values.map((value) => value.trim()).filter((value) => value !== ''))];
  return unique.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Analiza un extremo de rango y lo devuelve en las unidades de la fila; `undefined` si no está o es inválido. */
function parseBound(
  params: Map<string, string[]>,
  name: string,
  field: ScreenerRangeField,
  errors: string[],
): number | undefined {
  const text = singleValue(params, name, errors);
  if (text === undefined) return undefined;

  if (text === '') {
    errors.push(`«${name}»: está vacío; se esperaba un número.`);
    return undefined;
  }
  if (!NUMBER_PATTERN.test(text)) {
    errors.push(`«${name}»: «${text}» no es un número.`);
    return undefined;
  }
  const value = Number(text);
  if (!Number.isFinite(value)) {
    errors.push(`«${name}»: «${text}» no es un número finito.`);
    return undefined;
  }
  if (field.integer && !Number.isInteger(value)) {
    errors.push(`«${name}»: «${text}» debe ser un número entero.`);
    return undefined;
  }
  if (value < field.min || value > field.max) {
    errors.push(
      `«${name}»: ${text} está fuera de los límites (de ${field.min} a ${field.max}${
        field.urlUnitLabel ? ` ${field.urlUnitLabel}` : ''
      }).`,
    );
    return undefined;
  }
  const inRowUnits = field.urlFactor === 1 ? value : Math.round(value * field.urlFactor);
  return noNegativeZero(inRowUnits);
}

/**
 * Analiza los parámetros de URL del filtro. Es el ÚNICO analizador: lo usan la web y la API.
 *
 * Nombres en la URL (ver {@link SCREENER_PARAM_NAMES} y {@link SCREENER_FIELDS}):
 * - Listas, como parámetros REPETIDOS (hay industrias con comas, como «Hotels, Restaurants &
 *   Leisure»): `tipo=accion|etf`, `bolsa=...`, `industria=...`. Se recortan los espacios y se
 *   quitan los repetidos; el resultado va en orden alfabético.
 * - Rangos: `<param>_min` y `<param>_max` (`cap_min=10000`, `pe_max=25`). La capitalización va en
 *   MILLONES de USD y en la consulta sale en USD; los porcentajes, en porcentaje.
 * - `sma50` y `sma200`: `encima` o `debajo`.
 * - `ver=mios`: solo mis valores.
 * - `orden=<param de un campo>` y `dir=asc|desc`. Sin `orden` se ordena por capitalización; sin
 *   `dir`, en la dirección por defecto del campo ({@link ScreenerField.defaultDirection}).
 * - `vista`: solo para la web ({@link ScreenerView}); `resumen`, la de por defecto, queda como
 *   `undefined`.
 *
 * Lo inválido se IGNORA y suma un error en español que dice qué parámetro y por qué. La API
 * responde 400 si hay errores; la web los ignora. Es inválido:
 * - un número que no es finito o está fuera de los límites del campo, o un volumen que no es entero;
 * - un valor vacío;
 * - un rango con el mínimo mayor que el máximo (se ignoran los dos extremos);
 * - una lista de más de {@link SCREENER_LIST_MAX} valores (se ignora entera), o uno de sus valores
 *   vacío o de más de {@link SCREENER_LIST_VALUE_MAX_LENGTH} caracteres (se ignora ese valor);
 * - un valor que no es de los admitidos;
 * - un parámetro desconocido;
 * - un parámetro de valor único repetido (se ignora entero).
 */
export function parseScreenerParams(input: ScreenerParamsInput): ParsedScreenerParams {
  const errors: string[] = [];
  const params = collectParams(input, errors);
  const query = defaultScreenerQuery();

  for (const name of params.keys()) {
    if (!KNOWN_PARAMS.has(name)) errors.push(`«${name}»: parámetro desconocido.`);
  }

  // Listas.
  const typeValues = listValues(params, SCREENER_PARAM_NAMES.type, errors);
  if (typeValues) {
    const urlToType = Object.fromEntries(
      SCREENER_TYPES.map((type) => [SCREENER_TYPE_URL_VALUES[type], type]),
    ) as Record<string, ScreenerType>;
    const types = new Set<ScreenerType>();
    for (const value of typeValues) {
      if (Object.hasOwn(urlToType, value)) types.add(urlToType[value]!);
      else {
        errors.push(
          `«${SCREENER_PARAM_NAMES.type}»: «${value}» no es válido; los valores son ${describeValues(Object.keys(urlToType))}.`,
        );
      }
    }
    // Los dos tipos son lo mismo que ninguno: el universo son solo esos dos.
    if (types.size < SCREENER_TYPES.length) {
      query.types = SCREENER_TYPES.filter((type) => types.has(type));
    }
  }

  for (const [name, target] of [
    [SCREENER_PARAM_NAMES.exchange, 'exchanges'],
    [SCREENER_PARAM_NAMES.industry, 'industries'],
  ] as const) {
    const values = listValues(params, name, errors);
    if (!values) continue;
    if (values.length > SCREENER_LIST_MAX) {
      errors.push(
        `«${name}»: hay ${values.length} valores y el máximo es ${SCREENER_LIST_MAX}; se ignora la lista.`,
      );
      continue;
    }
    query[target] = canonicalList(values);
  }

  // Rangos.
  for (const field of SCREENER_FIELDS) {
    if (!field.filterable) continue;
    const minName = `${field.param}_min`;
    const maxName = `${field.param}_max`;
    const min = parseBound(params, minName, field, errors);
    const max = parseBound(params, maxName, field, errors);
    if (min !== undefined && max !== undefined && min > max) {
      errors.push(
        `«${minName}»: el mínimo (${min}) es mayor que el máximo («${maxName}»: ${max}).`,
      );
      continue;
    }
    if (min === undefined && max === undefined) continue;
    const range: ScreenerRange = {};
    if (min !== undefined) range.min = min;
    if (max !== undefined) range.max = max;
    query.ranges[field.key] = range;
  }

  // Medias.
  for (const [name, target] of [
    [SCREENER_PARAM_NAMES.sma50, 'sma50'],
    [SCREENER_PARAM_NAMES.sma200, 'sma200'],
  ] as const) {
    const position = enumValue(params, name, urlToSmaPosition(), errors);
    if (position !== undefined) query[target] = position;
  }

  // Mis valores.
  const mine = singleValue(params, SCREENER_PARAM_NAMES.mine, errors);
  if (mine !== undefined) {
    if (mine === SCREENER_MINE_URL_VALUE) query.mine = true;
    else {
      errors.push(
        `«${SCREENER_PARAM_NAMES.mine}»: «${mine}» no es válido; el único valor es «${SCREENER_MINE_URL_VALUE}».`,
      );
    }
  }

  // Orden.
  const sortParam = singleValue(params, SCREENER_PARAM_NAMES.sort, errors);
  let sortField: ScreenerSortKey = DEFAULT_SORT.field;
  if (sortParam !== undefined) {
    const field = FIELD_BY_PARAM.get(sortParam);
    if (field?.sortable) sortField = field.key;
    else {
      errors.push(
        `«${SCREENER_PARAM_NAMES.sort}»: «${sortParam}» no es válido; los valores son ${describeValues(
          SCREENER_FIELDS.filter((candidate) => candidate.sortable).map(
            (candidate) => candidate.param,
          ),
        )}.`,
      );
    }
  }
  const direction = enumValue(
    params,
    SCREENER_PARAM_NAMES.dir,
    { asc: 'asc', desc: 'desc' } as const,
    errors,
  );
  query.sort = {
    field: sortField,
    dir: direction ?? getScreenerField(sortField).defaultDirection,
  };

  // Vista.
  const view = enumValue(
    params,
    SCREENER_PARAM_NAMES.view,
    Object.fromEntries(SCREENER_VIEWS.map((value) => [value, value])) as Record<
      string,
      ScreenerView
    >,
    errors,
  );
  if (view !== undefined && view !== SCREENER_DEFAULT_VIEW) query.view = view;

  return { query, errors };
}

function urlToSmaPosition(): Record<string, SmaPosition> {
  return Object.fromEntries(
    SMA_POSITIONS.map((position) => [SMA_POSITION_URL_VALUES[position], position]),
  ) as Record<string, SmaPosition>;
}

// ---------------------------------------------------------------------------------------------
// Serializador
// ---------------------------------------------------------------------------------------------

/** Un número como texto, sin ceros sobrantes (`2.5`, `10`) y sin `-0`. */
function formatNumber(value: number): string {
  return String(noNegativeZero(value));
}

/**
 * Serializa una consulta como cadena de consulta CANÓNICA (sin «?»), la inversa de
 * {@link parseScreenerParams}:
 * - Omite todo lo que esté por defecto: sin filtros, orden por capitalización de mayor a menor (y,
 *   en el resto de campos, la dirección por defecto del campo) y la vista `resumen`. La consulta por
 *   defecto da la cadena vacía.
 * - El orden de los parámetros es fijo: `tipo`, `bolsa`, `industria`, los rangos en el orden de
 *   {@link SCREENER_FIELDS} (`_min` y luego `_max`), `sma50`, `sma200`, `ver`, `orden`, `dir`, `vista`.
 * - Las listas van ordenadas y sin repetidos; los dos tipos a la vez equivalen a ninguno.
 * - Los números van sin ceros sobrantes y la capitalización, en millones de USD.
 * - Los valores van codificados con `encodeURIComponent` (el espacio es `%20`).
 *
 * Ida y vuelta: `parseScreenerParams(serializeScreenerParams(q)).query` equivale a `q` (con las listas
 * ordenadas y sin repetidos). Dos consultas equivalentes dan el mismo texto, así que sirve para
 * comparar una consulta con un filtro guardado. No valida: una consulta con valores fuera de los
 * límites da un texto que el analizador rechazará.
 */
export function serializeScreenerParams(query: ScreenerQuery): string {
  const parts: string[] = [];
  const add = (name: string, value: string) => {
    parts.push(`${name}=${encodeURIComponent(value)}`);
  };

  const types = new Set(query.types);
  if (types.size > 0 && types.size < SCREENER_TYPES.length) {
    for (const type of SCREENER_TYPES) {
      if (types.has(type)) add(SCREENER_PARAM_NAMES.type, SCREENER_TYPE_URL_VALUES[type]);
    }
  }
  for (const value of canonicalList(query.exchanges)) add(SCREENER_PARAM_NAMES.exchange, value);
  for (const value of canonicalList(query.industries)) add(SCREENER_PARAM_NAMES.industry, value);

  for (const field of SCREENER_FIELDS) {
    if (!field.filterable) continue;
    const range = query.ranges[field.key];
    if (!range) continue;
    if (range.min !== undefined && Number.isFinite(range.min)) {
      add(`${field.param}_min`, formatNumber(range.min / field.urlFactor));
    }
    if (range.max !== undefined && Number.isFinite(range.max)) {
      add(`${field.param}_max`, formatNumber(range.max / field.urlFactor));
    }
  }

  if (query.sma50 !== undefined)
    add(SCREENER_PARAM_NAMES.sma50, SMA_POSITION_URL_VALUES[query.sma50]);
  if (query.sma200 !== undefined) {
    add(SCREENER_PARAM_NAMES.sma200, SMA_POSITION_URL_VALUES[query.sma200]);
  }
  if (query.mine) add(SCREENER_PARAM_NAMES.mine, SCREENER_MINE_URL_VALUE);

  const sortField = getScreenerField(query.sort.field);
  if (sortField.key !== DEFAULT_SORT.field) add(SCREENER_PARAM_NAMES.sort, sortField.param);
  if (query.sort.dir !== sortField.defaultDirection) add(SCREENER_PARAM_NAMES.dir, query.sort.dir);

  if (query.view !== undefined && query.view !== SCREENER_DEFAULT_VIEW) {
    add(SCREENER_PARAM_NAMES.view, query.view);
  }

  return parts.join('&');
}
