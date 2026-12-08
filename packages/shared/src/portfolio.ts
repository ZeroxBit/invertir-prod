import type { ApiErrorBody, InstrumentSummary } from './api';
import type { MarketDataKind } from './health';
import type { InstrumentType } from './market';

/**
 * Contratos del portafolio (Fase 5). Un solo portafolio, sin usuario: el proyecto es local y de un
 * solo usuario.
 *
 * La fuente de verdad son las OPERACIONES ({@link PortfolioTransaction}); las posiciones y las
 * ganancias se calculan siempre a partir de ellas y nunca se guardan.
 *
 * Convenciones de los números:
 * - Lo que escribe el usuario (cantidades, precios, importes, comisiones, tipos de cambio) viaja
 *   como TEXTO DECIMAL (`"10.5"`), para no perder exactitud con la coma flotante.
 * - Los resultados calculados son `number`, o `null` cuando no hay dato (falta un precio o un tipo
 *   de cambio): nunca se inventa.
 * - Los porcentajes (`...Percent`, `weight`) son fracciones: `0,25` es 25 %.
 */

/**
 * Tipos de operación, en el orden del enum `transaction_type` de la BD. (Un mismo día se aplican en
 * otro orden: splits, compras, ventas y dividendos; ver `docs/PLAN.md`, Fase 5.)
 */
export const TRANSACTION_TYPES = ['buy', 'sell', 'dividend', 'split'] as const;

/** Tipo de operación: compra, venta, dividendo o split. Coincide con el enum `transaction_type`. */
export type TransactionType = (typeof TRANSACTION_TYPES)[number];

/** Divisas base en las que se pueden ver los totales del portafolio. */
export const PORTFOLIO_CURRENCIES = ['USD', 'MXN'] as const;

/** Divisa base del portafolio: la de los totales. */
export type PortfolioCurrency = (typeof PORTFOLIO_CURRENCIES)[number];

/** Tipos de instrumento que se pueden tener en el portafolio: acciones, ETF (también irlandeses) y cripto. */
export const HOLDABLE_TYPES = [
  'stock',
  'etf',
  'crypto',
] as const satisfies readonly InstrumentType[];

/** Tipo de instrumento que se puede registrar en el portafolio. */
export type HoldableType = (typeof HOLDABLE_TYPES)[number];

/**
 * Indica si se pueden registrar operaciones de un instrumento de ese tipo (acciones, ETF y cripto;
 * las divisas, los índices, etc. no).
 */
export function isHoldable(type: InstrumentType): type is HoldableType {
  return (HOLDABLE_TYPES as readonly InstrumentType[]).includes(type);
}

/** Número máximo de posiciones abiertas a la vez. Acota el gasto de créditos del proveedor de datos. */
export const MAX_OPEN_POSITIONS = 30;

/** Longitud máxima de la nota de una operación. */
export const MAX_TRANSACTION_NOTE = 500;

/** Rangos de la serie histórica del valor del portafolio. `MAX` es desde la primera operación. */
export const PORTFOLIO_RANGES = ['1M', '3M', '6M', 'YTD', '1Y', '5Y', 'MAX'] as const;

/** Rango de la serie histórica del portafolio. */
export type PortfolioRange = (typeof PORTFOLIO_RANGES)[number];

/** Número de operaciones por página si no se indica `limit`. */
export const TRANSACTIONS_DEFAULT_LIMIT = 50;

/** Número máximo de operaciones por página (`limit`). */
export const TRANSACTIONS_MAX_LIMIT = 200;

// ---------------------------------------------------------------------------------------------
// Divisas
// ---------------------------------------------------------------------------------------------

/**
 * Divisas de cotización admitidas en las posiciones. `GBX` son peniques: 1 GBP = 100 GBX (los ETF
 * irlandeses de Londres cotizan en peniques).
 */
export const SUPPORTED_HOLDING_CURRENCIES = ['USD', 'EUR', 'GBP', 'GBX'] as const;

/** Divisa de cotización admitida en las posiciones. */
export type HoldingCurrency = (typeof SUPPORTED_HOLDING_CURRENCIES)[number];

/** Divisa principal de una divisa de cotización y cuántas unidades de la de cotización hay en una. */
export interface MajorCurrency {
  /** Código de la divisa principal (por ejemplo, `GBP` para `GBX`). */
  currency: string;
  /** Unidades de la divisa de cotización por cada unidad de la principal (100 para `GBX`; 1 en el resto). */
  divisor: number;
}

/**
 * Divisa principal de una divisa de cotización: `GBX` (peniques) es `GBP` con divisor 100; el resto,
 * ella misma con divisor 1. El código se normaliza a mayúsculas y sin espacios.
 *
 * @example
 * majorCurrency('GBX'); // { currency: 'GBP', divisor: 100 }
 * majorCurrency('usd'); // { currency: 'USD', divisor: 1 }
 */
export function majorCurrency(currency: string): MajorCurrency {
  const code = currency.trim().toUpperCase();
  if (code === 'GBX') return { currency: 'GBP', divisor: 100 };
  return { currency: code, divisor: 1 };
}

/**
 * Pares de divisas que sirven para convertir el portafolio, en el orden en que se piden. Solo se
 * siguen con vela diaria (1 crédito al día cada uno).
 */
export const FX_PAIRS = ['EUR/USD', 'GBP/USD', 'USD/MXN'] as const;

/** Par de divisas con el que se convierte el portafolio. */
export type FxPair = (typeof FX_PAIRS)[number];

/**
 * Pares de divisas necesarios para convertir las posiciones, según las divisas de cotización de los
 * instrumentos con operaciones (puede haber repetidas):
 * - `USD/MXN` siempre que haya alguna divisa (es decir, alguna operación), para poder ver los totales
 *   en pesos;
 * - `EUR/USD` si hay operaciones en `EUR`;
 * - `GBP/USD` si hay operaciones en `GBP` o `GBX`.
 *
 * Con una lista vacía no hace falta ningún par. Las divisas no admitidas no añaden pares. El resultado
 * va sin repetidos y en el orden de {@link FX_PAIRS}.
 */
export function fxPairsFor(currencies: readonly string[]): FxPair[] {
  if (currencies.length === 0) return [];
  const codes = new Set(currencies.map((currency) => currency.trim().toUpperCase()));
  const needed = new Set<FxPair>(['USD/MXN']);
  if (codes.has('EUR')) needed.add('EUR/USD');
  if (codes.has('GBP') || codes.has('GBX')) needed.add('GBP/USD');
  return FX_PAIRS.filter((pair) => needed.has(pair));
}

// ---------------------------------------------------------------------------------------------
// Operaciones
// ---------------------------------------------------------------------------------------------

/** Campos que comparten todas las operaciones al crearlas. */
interface TransactionInputBase {
  /** Símbolo del instrumento (acción, ETF o cripto). */
  symbol: string;
  /** Fecha de la operación, en formato `YYYY-MM-DD`. No puede ser futura. */
  date: string;
  /** Nota libre, de hasta {@link MAX_TRANSACTION_NOTE} caracteres. */
  note?: string;
}

/** Compra o venta. */
export interface TradeTransactionInput extends TransactionInputBase {
  /** `buy` (compra) o `sell` (venta). */
  type: 'buy' | 'sell';
  /** Número de unidades, texto decimal mayor que cero. */
  quantity: string;
  /** Precio por unidad en la divisa del instrumento, texto decimal (cero o más). */
  price: string;
  /** Comisión en la divisa del instrumento, texto decimal (cero o más). Por defecto `0`. */
  fee?: string;
  /**
   * Dólares por 1 unidad de la divisa PRINCIPAL del instrumento (por 1 GBP aunque cotice en GBX),
   * texto decimal mayor que cero. Si no se indica, se usa el cierre diario del par en esa fecha.
   */
  fxRate?: string;
}

/** Dividendo cobrado. */
export interface DividendTransactionInput extends TransactionInputBase {
  /** Tipo de operación. */
  type: 'dividend';
  /** Importe total BRUTO recibido en la divisa del instrumento, texto decimal mayor que cero. */
  amount: string;
  /** Retención o comisión en la divisa del instrumento, texto decimal (cero o más). Por defecto `0`. */
  fee?: string;
  /** Dólares por 1 unidad de la divisa principal; ver {@link TradeTransactionInput.fxRate}. */
  fxRate?: string;
}

/** Split: cada `splitFrom` acciones pasan a ser `splitTo` (por ejemplo, 1 a 4: `splitFrom` 1, `splitTo` 4). */
export interface SplitTransactionInput extends TransactionInputBase {
  /** Tipo de operación. */
  type: 'split';
  /** Acciones de antes del split, entero mayor que cero. */
  splitFrom: number;
  /** Acciones de después del split, entero mayor que cero y distinto de `splitFrom`. */
  splitTo: number;
}

/**
 * Cuerpo para crear (`POST`) o reemplazar (`PUT`) una operación. Es una unión discriminada por
 * `type`.
 */
export type TransactionInput =
  TradeTransactionInput | DividendTransactionInput | SplitTransactionInput;

/** Una operación del portafolio, tal como la devuelve la API. */
export interface PortfolioTransaction {
  /** Identificador de la operación. */
  id: number;
  /** Instrumento de la operación. */
  instrument: InstrumentSummary;
  /** Tipo de operación. */
  type: TransactionType;
  /** Fecha de la operación, en formato `YYYY-MM-DD`. */
  date: string;
  /** Unidades (compra y venta), texto decimal; `null` en dividendos y splits. */
  quantity: string | null;
  /** Precio por unidad (compra y venta), texto decimal; `null` en dividendos y splits. */
  price: string | null;
  /** Importe bruto (dividendos), texto decimal; `null` en el resto. */
  amount: string | null;
  /** Comisión o retención, texto decimal (`"0"` si no hubo). */
  fee: string;
  /** Acciones antes del split (splits); `null` en el resto. */
  splitFrom: number | null;
  /** Acciones después del split (splits); `null` en el resto. */
  splitTo: number | null;
  /** Tipo de cambio escrito por el usuario (ver {@link TradeTransactionInput.fxRate}), o `null` si es automático. */
  fxRate: string | null;
  /** Nota, o `null` si no hay. */
  note: string | null;
  /** Momento en que se registró la operación, en formato ISO 8601. */
  createdAt: string;
  /** Momento de la última modificación, en formato ISO 8601. */
  updatedAt: string;
}

/** Parámetros de consulta de `GET /portfolio/transactions`. */
export interface TransactionsQuery {
  /** Solo las operaciones de este símbolo. */
  symbol?: string;
  /** Solo las operaciones de este tipo. */
  type?: TransactionType;
  /** Desde esta fecha (inclusive), en formato `YYYY-MM-DD`. */
  from?: string;
  /** Hasta esta fecha (inclusive), en formato `YYYY-MM-DD`. */
  to?: string;
  /** Cursor opaco de la página siguiente (el `nextCursor` de la respuesta anterior). */
  cursor?: string;
  /** Operaciones por página: por defecto {@link TRANSACTIONS_DEFAULT_LIMIT}, como máximo {@link TRANSACTIONS_MAX_LIMIT}. */
  limit?: number;
}

/** Respuesta de `GET /portfolio/transactions`: una página, de la más reciente a la más antigua. */
export interface TransactionsResponse {
  /** Operaciones de la página, de la más reciente a la más antigua. */
  items: PortfolioTransaction[];
  /** Cursor opaco para pedir la página siguiente, o `null` si no hay más. */
  nextCursor: string | null;
}

// ---------------------------------------------------------------------------------------------
// Errores
// ---------------------------------------------------------------------------------------------

/** Código del error "no tenías tantas acciones en esa fecha". */
export const INSUFFICIENT_QUANTITY_ERROR_CODE = 'insufficient_quantity';

/**
 * Detalles del error `insufficient_quantity`: una venta (al crearla, editarla o al borrar o editar
 * otra operación) dejaría más unidades vendidas de las que se tenían en esa fecha.
 */
export interface InsufficientQuantityDetails {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Fecha (`YYYY-MM-DD`) en la que se quedarían unidades de menos. */
  date: string;
  /** Unidades que se tenían en esa fecha, texto decimal. */
  available: string;
  /** Unidades que se pretendían vender, texto decimal. */
  requested: string;
}

/**
 * Cuerpo de la respuesta de error `insufficient_quantity`: un {@link ApiErrorBody} con el código y los
 * detalles. `message` va en español y se puede mostrar tal cual.
 */
export interface InsufficientQuantityErrorBody extends ApiErrorBody {
  /** Código del error ({@link INSUFFICIENT_QUANTITY_ERROR_CODE}). */
  code: typeof INSUFFICIENT_QUANTITY_ERROR_CODE;
  /** Qué falta y dónde. */
  details: InsufficientQuantityDetails;
}

/** Indica si el cuerpo de un error de la API es un {@link InsufficientQuantityErrorBody}. */
export function isInsufficientQuantityError(body: unknown): body is InsufficientQuantityErrorBody {
  if (typeof body !== 'object' || body === null) return false;
  const candidate = body as { code?: unknown; details?: unknown };
  if (candidate.code !== INSUFFICIENT_QUANTITY_ERROR_CODE) return false;
  if (typeof candidate.details !== 'object' || candidate.details === null) return false;
  const details = candidate.details as Record<string, unknown>;
  return (
    typeof details['symbol'] === 'string' &&
    typeof details['date'] === 'string' &&
    typeof details['available'] === 'string' &&
    typeof details['requested'] === 'string'
  );
}

// ---------------------------------------------------------------------------------------------
// Posiciones y totales
// ---------------------------------------------------------------------------------------------

/**
 * Un importe en las dos divisas: la local (la del instrumento; para `GBX`, en peniques) y la base del
 * portafolio. Es `null` cuando falta un dato para calcularlo.
 */
export interface MoneyPair {
  /** Importe en la divisa del instrumento, o `null` si no hay dato. */
  local: number | null;
  /** Importe en la divisa base del portafolio, o `null` si no hay dato (por ejemplo, falta un tipo de cambio). */
  base: number | null;
}

/** Códigos de los avisos de datos que faltan. */
export const PORTFOLIO_WARNING_CODES = [
  'missing_price',
  'missing_fx_rate',
  'missing_history',
] as const;

/**
 * Qué dato falta:
 * - `missing_price`: no hay cotización del instrumento.
 * - `missing_fx_rate`: no hay tipo de cambio para convertir (el importe queda "sin dato").
 * - `missing_history`: faltan velas diarias para el histórico.
 */
export type PortfolioWarningCode = (typeof PORTFOLIO_WARNING_CODES)[number];

/** Aviso de un dato que falta. */
export interface PortfolioWarning {
  /** Qué falta. */
  code: PortfolioWarningCode;
  /** Símbolo al que se refiere: el del instrumento o, en `missing_fx_rate`, el del par (por ejemplo, `EUR/USD`). */
  symbol: string;
  /** Fecha (`YYYY-MM-DD`) a la que se refiere, si el dato falta en una fecha concreta. */
  date?: string;
}

/** Una posición abierta. */
export interface PortfolioPosition {
  /** Instrumento de la posición. */
  instrument: InstrumentSummary;
  /** Unidades que se tienen, texto decimal. */
  quantity: string;
  /** Costo promedio por unidad en la divisa del instrumento (incluye las comisiones de compra), o `null` si no hay dato. */
  averageCost: number | null;
  /** Última cotización en la divisa del instrumento, o `null` si no hay. */
  price: number | null;
  /** Momento de esa cotización, en formato ISO 8601, o `null` si no hay. */
  priceAt: string | null;
  /** Costo de lo que se tiene (cantidad por costo promedio). */
  cost: MoneyPair;
  /** Valor actual (cantidad por precio). */
  value: MoneyPair;
  /** Ganancia no realizada (valor menos costo). */
  unrealizedGain: MoneyPair;
  /**
   * Ganancia del día: describe la SESIÓN de la cotización. Es (unidades al terminar la sesión) × precio
   * + ventas de la sesión − compras de la sesión − valor al cierre anterior de las unidades con las que
   * empezó (ajustadas por un split de la sesión). Las ventas y compras de la sesión (las de fecha igual
   * a la de la sesión de la cotización) van sin comisión; las de fecha posterior no cuentan. En la
   * divisa base, todo al tipo de cambio actual.
   */
  dayGain: MoneyPair;
  /** Ganancia realizada con las ventas. */
  realizedGain: MoneyPair;
  /** Dividendos netos cobrados. */
  dividends: MoneyPair;
  /** Ganancia total: no realizada + realizada + dividendos. */
  totalGain: MoneyPair;
  /** Ganancia no realizada entre el costo, en la divisa base (fracción), o `null` si no hay dato. */
  unrealizedGainPercent: number | null;
  /**
   * Ganancia del día entre (el valor al cierre anterior + lo comprado en la sesión, sin comisión), en
   * la divisa base (fracción), o `null` si no hay dato o el denominador es 0 (por ejemplo, una posición
   * cuya única compra es posterior a la sesión). Lo comprado en la sesión cuenta en el denominador
   * porque también es capital puesto en juego.
   */
  dayGainPercent: number | null;
  /** Fracción del valor total del portafolio que representa, o `null` si no hay dato. */
  weight: number | null;
  /** Datos que faltan para esta posición. */
  warnings: PortfolioWarning[];
}

/** Una posición ya cerrada (se vendió todo): lo que dejó. */
export interface ClosedPosition {
  /** Instrumento de la posición. */
  instrument: InstrumentSummary;
  /** Ganancia realizada con las ventas. */
  realizedGain: MoneyPair;
  /** Dividendos netos cobrados. */
  dividends: MoneyPair;
  /** Ganancia total: realizada + dividendos. */
  totalGain: MoneyPair;
  /** Fecha (`YYYY-MM-DD`) de la venta que la cerró. */
  closedAt: string;
}

/**
 * Totales del portafolio en la divisa base. La identidad que siempre se cumple:
 * `totalGain` = `value` − `netContributed` = `unrealizedGain` + `realizedGain` + `dividends`. Cada
 * total es `null` si falta algún dato de las posiciones que lo componen.
 */
export interface PortfolioTotals {
  /** Valor actual de las posiciones abiertas. */
  value: number | null;
  /** Costo de las posiciones abiertas. */
  cost: number | null;
  /** Capital neto aportado: compras menos ventas y dividendos netos. */
  netContributed: number | null;
  /** Ganancia no realizada. */
  unrealizedGain: number | null;
  /** Ganancia realizada. */
  realizedGain: number | null;
  /** Dividendos netos cobrados. */
  dividends: number | null;
  /** Ganancia total. */
  totalGain: number | null;
  /** Ganancia total entre el total comprado (fracción). */
  totalGainPercent: number | null;
  /** Ganancia del día: la de la sesión de la cotización, ver {@link PortfolioPosition.dayGain}. Incluye las posiciones cerradas (hoy o después de la sesión) que tenían unidades u operaciones en ella. */
  dayGain: number | null;
  /** Ganancia del día entre (el valor al cierre anterior + lo comprado en la sesión), en fracción: ver {@link PortfolioPosition.dayGainPercent}. */
  dayGainPercent: number | null;
}

/** Una porción de la distribución del portafolio. */
export interface AllocationSlice {
  /** Clave de la porción (el símbolo, el tipo, la industria o la divisa). */
  key: string;
  /** Texto en español para mostrarla. */
  label: string;
  /** Valor de la porción en la divisa base. */
  value: number;
  /** Fracción del valor total. */
  weight: number;
}

/** Distribución del valor del portafolio, de la porción mayor a la menor. */
export interface PortfolioAllocation {
  /** Por instrumento. */
  byInstrument: AllocationSlice[];
  /** Por tipo de instrumento (acción, ETF o cripto). */
  byType: AllocationSlice[];
  /** Por industria (las que no tienen, juntas en una). */
  byIndustry: AllocationSlice[];
  /** Por divisa de cotización. */
  byCurrency: AllocationSlice[];
}

/** De dónde sale un tipo de cambio: la cotización actual (`quote`) o el último cierre diario (`daily`). */
export type FxRateSource = 'quote' | 'daily';

/** Tipo de cambio usado para convertir el valor actual. */
export interface PortfolioFxRate {
  /** Par (por ejemplo, `EUR/USD`). */
  pair: string;
  /** Tipo de cambio: unidades de la divisa de la derecha por una de la izquierda. */
  rate: number;
  /** Momento del dato, en formato ISO 8601. */
  at: string;
  /** De dónde sale. */
  source: FxRateSource;
}

/** Respuesta de `GET /portfolio?currency=`. */
export interface PortfolioResponse {
  /** Divisa base de los totales. */
  currency: PortfolioCurrency;
  /** Totales del portafolio. */
  totals: PortfolioTotals;
  /** Posiciones abiertas, de mayor a menor valor. */
  positions: PortfolioPosition[];
  /** Posiciones cerradas, de la más reciente a la más antigua. */
  closedPositions: ClosedPosition[];
  /** Distribución del valor. */
  allocation: PortfolioAllocation;
  /** Tipos de cambio usados. */
  fxRates: PortfolioFxRate[];
  /** Datos que faltan en todo el portafolio. */
  warnings: PortfolioWarning[];
  /** Tipo de datos de mercado (`mock` si los precios son simulados y las ganancias no son reales), o `null` si no se sabe. */
  marketDataKind: MarketDataKind | null;
  /** Cada cuántos segundos se actualizan las cotizaciones, o `null` si todavía no se sabe. */
  quoteIntervalSeconds: number | null;
  /** Máximo de posiciones abiertas ({@link MAX_OPEN_POSITIONS}). */
  maxOpenPositions: number;
}

/** Un punto de la serie histórica del portafolio. */
export interface PortfolioHistoryPoint {
  /** Fecha de la sesión, en formato `YYYY-MM-DD`. */
  date: string;
  /** Valor del portafolio al cierre de esa fecha en la divisa base, o `null` si falta algún dato. */
  value: number | null;
  /** Capital neto aportado hasta esa fecha en la divisa base, o `null` si falta algún tipo de cambio. */
  netContributed: number | null;
}

/** Respuesta de `GET /portfolio/history?range=&currency=`. */
export interface PortfolioHistoryResponse {
  /** Divisa base de los valores. */
  currency: PortfolioCurrency;
  /** Rango pedido. */
  range: PortfolioRange;
  /** Un punto por sesión, de la más antigua a la más reciente. */
  points: PortfolioHistoryPoint[];
}
