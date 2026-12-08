import type { InstrumentType } from './market';

/**
 * Contratos de los fundamentales (Fase 4). Solo las acciones de EE.UU. tienen estados financieros.
 *
 * Los estados (resultados, balance y flujo de efectivo) salen de la SEC (EDGAR) y se normalizan a
 * las partidas de {@link INCOME_ITEMS}, {@link BALANCE_ITEMS} y {@link CASHFLOW_ITEMS}. El perfil
 * complementario, los resultados y las recomendaciones de analistas salen de Finnhub (opcional).
 * Los ratios no se guardan: la API los calcula con los estados y la última cotización.
 *
 * Convenciones de los números:
 * - Los importes están en la divisa del instrumento, en unidades (no en miles ni en millones).
 * - Las acciones, en unidades. Los importes por acción, en la divisa.
 * - `costOfRevenue`, `interestExpense`, `capex`, `dividendsPaid` y `buybacks` son importes POSITIVOS
 *   (salidas de dinero expresadas como magnitud). El resto conserva el signo del informe, por
 *   ejemplo `investingCashFlow` y `financingCashFlow` suelen ser negativos.
 * - Un número `null` (o una partida ausente) significa "sin dato": nunca se inventa.
 */

/** Tipos de estado financiero, en el orden de las pestañas. */
export const STATEMENT_TYPES = ['income', 'balance', 'cashflow'] as const;

/** Tipo de estado financiero: resultados, balance general o flujo de efectivo. */
export type StatementType = (typeof STATEMENT_TYPES)[number];

/** Título en español de cada estado financiero. */
export const STATEMENT_TITLES: Readonly<Record<StatementType, string>> = {
  income: 'Estado de resultados',
  balance: 'Balance general',
  cashflow: 'Flujo de efectivo',
};

/** Tipos de periodo de un estado financiero (coinciden con el enum `period_type` de la BD). */
export const PERIOD_TYPES = ['annual', 'quarter'] as const;

/** Periodo de un estado financiero: anual o trimestral. */
export type PeriodType = (typeof PERIOD_TYPES)[number];

/** Periodos fiscales: el año completo (`FY`) y los cuatro trimestres. */
export const FISCAL_PERIODS = ['FY', 'Q1', 'Q2', 'Q3', 'Q4'] as const;

/** Periodo fiscal de un estado financiero: `FY` (anual) o `Q1` a `Q4`. */
export type FiscalPeriod = (typeof FISCAL_PERIODS)[number];

/**
 * Estados de la carga de los fundamentales de un instrumento (coinciden con el enum
 * `fundamentals_state` de la BD):
 * - `pending`: todavía no se ha pedido la carga.
 * - `loading`: el worker los está cargando.
 * - `ready`: hay datos.
 * - `unavailable`: la fuente no tiene datos de este instrumento (por ejemplo, no presenta ante la SEC).
 * - `error`: la carga falló; se reintenta.
 */
export const FUNDAMENTALS_STATUSES = [
  'pending',
  'loading',
  'ready',
  'unavailable',
  'error',
] as const;

/** Estado de la carga de los fundamentales de un instrumento. */
export type FundamentalsStatus = (typeof FUNDAMENTALS_STATUSES)[number];

/**
 * Qué mide una partida: un importe en la divisa (`currency`), un importe por acción (`perShare`) o
 * un número de acciones (`shares`).
 */
export type StatementItemUnit = 'currency' | 'perShare' | 'shares';

/** Definición de una partida normalizada de un estado financiero. */
export interface StatementItemDefinition<K extends string = string> {
  /** Clave de la partida: es la que se usa en los datos (por ejemplo, `revenue`). */
  key: K;
  /** Etiqueta en español para las tablas. */
  label: string;
  /** Qué mide la partida. */
  unit: StatementItemUnit;
  /**
   * `true` si la partida no viene en el informe sino que la calcula la plataforma. Hoy solo el flujo
   * de caja libre (`freeCashFlow` = flujo operativo − `capex`).
   */
  computed?: true;
}

/** Partidas del estado de resultados, en el orden en que se muestran. */
export const INCOME_ITEMS = [
  { key: 'revenue', label: 'Ingresos', unit: 'currency' },
  { key: 'costOfRevenue', label: 'Costo de ventas', unit: 'currency' },
  { key: 'grossProfit', label: 'Utilidad bruta', unit: 'currency' },
  { key: 'researchAndDevelopment', label: 'Investigación y desarrollo', unit: 'currency' },
  { key: 'sellingGeneralAdmin', label: 'Ventas, generales y administración', unit: 'currency' },
  { key: 'operatingIncome', label: 'Utilidad operativa', unit: 'currency' },
  { key: 'interestExpense', label: 'Gastos por intereses', unit: 'currency' },
  { key: 'pretaxIncome', label: 'Utilidad antes de impuestos', unit: 'currency' },
  { key: 'incomeTax', label: 'Impuestos a la utilidad', unit: 'currency' },
  { key: 'netIncome', label: 'Utilidad neta', unit: 'currency' },
  { key: 'epsBasic', label: 'BPA básico', unit: 'perShare' },
  { key: 'epsDiluted', label: 'BPA diluido', unit: 'perShare' },
  { key: 'sharesDiluted', label: 'Acciones diluidas (promedio)', unit: 'shares' },
] as const satisfies readonly StatementItemDefinition[];

/** Partidas del balance general, en el orden en que se muestran. */
export const BALANCE_ITEMS = [
  { key: 'cash', label: 'Efectivo y equivalentes', unit: 'currency' },
  { key: 'shortTermInvestments', label: 'Inversiones a corto plazo', unit: 'currency' },
  { key: 'receivables', label: 'Cuentas por cobrar', unit: 'currency' },
  { key: 'inventory', label: 'Inventarios', unit: 'currency' },
  { key: 'totalCurrentAssets', label: 'Activos circulantes', unit: 'currency' },
  { key: 'ppe', label: 'Propiedad, planta y equipo', unit: 'currency' },
  { key: 'goodwill', label: 'Crédito mercantil', unit: 'currency' },
  { key: 'totalAssets', label: 'Activos totales', unit: 'currency' },
  { key: 'accountsPayable', label: 'Cuentas por pagar', unit: 'currency' },
  { key: 'totalCurrentLiabilities', label: 'Pasivos circulantes', unit: 'currency' },
  { key: 'shortTermDebt', label: 'Deuda a corto plazo', unit: 'currency' },
  { key: 'longTermDebt', label: 'Deuda a largo plazo', unit: 'currency' },
  { key: 'totalLiabilities', label: 'Pasivos totales', unit: 'currency' },
  { key: 'equity', label: 'Capital contable', unit: 'currency' },
  { key: 'sharesOutstanding', label: 'Acciones en circulación', unit: 'shares' },
] as const satisfies readonly StatementItemDefinition[];

/** Partidas del flujo de efectivo, en el orden en que se muestran. */
export const CASHFLOW_ITEMS = [
  { key: 'operatingCashFlow', label: 'Flujo de efectivo operativo', unit: 'currency' },
  { key: 'capex', label: 'Inversión en activos fijos (CAPEX)', unit: 'currency' },
  { key: 'freeCashFlow', label: 'Flujo de caja libre', unit: 'currency', computed: true },
  { key: 'depreciationAmortization', label: 'Depreciación y amortización', unit: 'currency' },
  { key: 'dividendsPaid', label: 'Dividendos pagados', unit: 'currency' },
  { key: 'buybacks', label: 'Recompra de acciones', unit: 'currency' },
  { key: 'investingCashFlow', label: 'Flujo de efectivo de inversión', unit: 'currency' },
  { key: 'financingCashFlow', label: 'Flujo de efectivo de financiamiento', unit: 'currency' },
  { key: 'dividendPerShare', label: 'Dividendo por acción', unit: 'perShare' },
] as const satisfies readonly StatementItemDefinition[];

/** Clave de una partida del estado de resultados. */
export type IncomeItemKey = (typeof INCOME_ITEMS)[number]['key'];

/** Clave de una partida del balance general. */
export type BalanceItemKey = (typeof BALANCE_ITEMS)[number]['key'];

/** Clave de una partida del flujo de efectivo. */
export type CashflowItemKey = (typeof CASHFLOW_ITEMS)[number]['key'];

/** Partidas de cada estado financiero, por tipo de estado. */
export const STATEMENT_ITEMS: Readonly<Record<StatementType, readonly StatementItemDefinition[]>> =
  {
    income: INCOME_ITEMS,
    balance: BALANCE_ITEMS,
    cashflow: CASHFLOW_ITEMS,
  };

/** Valores del estado de resultados de un periodo; `null` es "sin dato". */
export type IncomeValues = Record<IncomeItemKey, number | null>;

/** Valores del balance general de un periodo; `null` es "sin dato". */
export type BalanceValues = Record<BalanceItemKey, number | null>;

/** Valores del flujo de efectivo de un periodo; `null` es "sin dato". */
export type CashflowValues = Record<CashflowItemKey, number | null>;

/**
 * Forma del JSON `data` de la tabla `financial_statements`: las partidas normalizadas de un periodo.
 * Una partida ausente equivale a `null` (sin dato).
 */
export interface FinancialStatementData {
  /** Estado de resultados. */
  income: Partial<IncomeValues>;
  /** Balance general, al cierre del periodo. */
  balance: Partial<BalanceValues>;
  /** Flujo de efectivo del periodo. */
  cashflow: Partial<CashflowValues>;
}

/** Los estados financieros de un periodo (un año o un trimestre) de una acción. */
export interface FinancialStatementRow {
  /** Si es anual o trimestral. */
  periodType: PeriodType;
  /** Año fiscal al que pertenece el periodo. */
  fiscalYear: number;
  /** `FY` si es anual; `Q1` a `Q4` si es trimestral. */
  fiscalPeriod: FiscalPeriod;
  /** Último día del periodo, en formato `YYYY-MM-DD`. */
  periodEnd: string;
  /** Formulario de la SEC del que sale (`10-K`, `10-Q`...), si se conoce. */
  form?: string;
  /** Momento en que se presentó el informe ante la SEC, en formato ISO 8601, si se conoce. */
  filedAt?: string;
  /**
   * `true` si el periodo es un cálculo y no viene en un informe: el cuarto trimestre (año completo
   * menos T1, T2 y T3) o un trimestre obtenido restando flujos acumulados.
   */
  derived: boolean;
  /** Estado de resultados. */
  income: IncomeValues;
  /** Balance general, al cierre del periodo. */
  balance: BalanceValues;
  /** Flujo de efectivo del periodo. */
  cashflow: CashflowValues;
}

/** Respuesta de `GET /instruments/:symbol/financials`. */
export interface FinancialsResponse {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Divisa de los importes (código ISO 4217, por ejemplo, `USD`). */
  currency: string;
  /** Si los periodos son anuales o trimestrales. */
  periodType: PeriodType;
  /** Periodos del más reciente al más antiguo (por `periodEnd`). */
  rows: FinancialStatementRow[];
}

/** Número de periodos de `GET /instruments/:symbol/financials` si no se indica `limit`. */
export const FINANCIALS_DEFAULT_LIMIT: Readonly<Record<PeriodType, number>> = {
  annual: 10,
  quarter: 12,
};

/** Número máximo de periodos de `GET /instruments/:symbol/financials` (`limit`). */
export const FINANCIALS_MAX_LIMIT: Readonly<Record<PeriodType, number>> = {
  annual: 12,
  quarter: 24,
};

/** Ratios de un periodo para los gráficos de evolución. No dependen de la cotización. */
export interface RatiosHistoryPoint {
  /** Fin del periodo, en formato `YYYY-MM-DD`. */
  periodEnd: string;
  /** Año fiscal. */
  fiscalYear: number;
  /** `FY` o `Q1` a `Q4`. */
  fiscalPeriod: FiscalPeriod;
  /** Utilidad bruta / ingresos del periodo. */
  grossMargin: number | null;
  /** Utilidad operativa / ingresos del periodo. */
  operatingMargin: number | null;
  /** Utilidad neta / ingresos del periodo. */
  netMargin: number | null;
  /** Utilidad neta del año (o de los 4 trimestres hasta ese) / promedio del capital contable. */
  roe: number | null;
  /** Utilidad neta del año (o de los 4 trimestres hasta ese) / promedio de los activos. */
  roa: number | null;
  /**
   * Deuda total / capital contable al cierre. En las entidades financieras (`isFinancial`) es `null`.
   */
  debtToEquity: number | null;
  /** Activos circulantes / pasivos circulantes al cierre. */
  currentRatio: number | null;
}

/** Respuesta de `GET /instruments/:symbol/ratios/history`. */
export interface RatiosHistoryResponse {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Si los periodos son anuales o trimestrales. */
  periodType: PeriodType;
  /** Ratios de cada periodo, del más reciente al más antiguo (por `periodEnd`). */
  points: RatiosHistoryPoint[];
}

/** Perfil de la empresa. Los datos que la fuente no trae no vienen en la respuesta. */
export interface CompanyProfile {
  /** Número CIK de la SEC, de 10 dígitos con ceros a la izquierda. */
  cik: string;
  /** Razón social registrada. */
  legalName: string;
  /** Código SIC de la SEC (4 dígitos). */
  sicCode?: string;
  /** Descripción del código SIC. */
  sicDescription?: string;
  /** Industria (Finnhub). */
  industry?: string;
  /** Cierre del año fiscal en formato `MMDD` (por ejemplo, `0928`). */
  fiscalYearEnd?: string;
  /** Estado de incorporación. */
  stateOfIncorporation?: string;
  /** Sitio web de la empresa. */
  website?: string;
  /** Fecha de la salida a bolsa, en formato `YYYY-MM-DD`. */
  ipoDate?: string;
  /** Acciones en circulación (unidades). */
  sharesOutstanding?: number;
  /** Capitalización de mercado en dólares (unidades, no millones). */
  marketCap?: number;
  /** Beta (volatilidad frente al mercado). */
  beta?: number;
  /**
   * `true` si la empresa es una entidad financiera (código SIC de 6000 a 6799: bancos, aseguradoras,
   * corredurías, fondos...). En ellas la deuda y el efectivo son parte del negocio, así que la API
   * deja `debtToEquity` y `evEbitda` en `null`: no son significativos. Lo informa la API; la fuente
   * (SEC) solo trae el código SIC.
   */
  isFinancial?: boolean;
}

/** Primer y último código SIC (inclusive) de las entidades financieras. */
export const FINANCIAL_SIC_RANGE = { min: 6000, max: 6799 } as const;

/**
 * Indica si un código SIC corresponde a una entidad financiera (de 6000 a 6799). Un código ausente o
 * que no es un número de 4 dígitos no lo es.
 */
export function isFinancialSic(sicCode: string | null | undefined): boolean {
  if (typeof sicCode !== 'string' || !/^\d{4}$/.test(sicCode.trim())) return false;
  const code = Number(sicCode.trim());
  return code >= FINANCIAL_SIC_RANGE.min && code <= FINANCIAL_SIC_RANGE.max;
}

/**
 * De dónde sale el precio con el que se calcularon los ratios: la última cotización (`quote`) o el
 * precio implícito del perfil de Finnhub (`profile`: capitalización / acciones en circulación).
 */
export type PriceSource = 'quote' | 'profile';

/**
 * Ratios financieros, calculados en la API con los estados y la última cotización. Los de ingresos
 * usan los últimos cuatro trimestres (TTM). Los porcentajes (márgenes, rendimientos, crecimiento)
 * son fracciones: `0,25` es 25 %. Los múltiplos (`pe`, `ps`, `pb`, `evEbitda`) son "veces". Un ratio
 * que no se puede calcular (falta un dato o el denominador es cero o negativo) es `null`.
 */
export interface FundamentalRatios {
  /** Precio / utilidad por acción (P/E). */
  pe: number | null;
  /** Capitalización / ingresos (P/S). */
  ps: number | null;
  /** Capitalización / capital contable (P/B). */
  pb: number | null;
  /** Valor empresa / EBITDA. */
  evEbitda: number | null;
  /** Utilidad bruta / ingresos. */
  grossMargin: number | null;
  /** Utilidad operativa / ingresos. */
  operatingMargin: number | null;
  /** Utilidad neta / ingresos. */
  netMargin: number | null;
  /** Rentabilidad sobre el capital contable (ROE). */
  roe: number | null;
  /** Rentabilidad sobre los activos (ROA). */
  roa: number | null;
  /** Deuda / capital contable. */
  debtToEquity: number | null;
  /** Activos circulantes / pasivos circulantes. */
  currentRatio: number | null;
  /** Flujo de caja libre / capitalización. */
  freeCashFlowYield: number | null;
  /** Dividendos por acción anuales / precio. */
  dividendYield: number | null;
  /** Dividendos pagados / utilidad neta. */
  payoutRatio: number | null;
  /** Crecimiento de los ingresos frente al mismo periodo del año anterior. */
  revenueGrowthYoY: number | null;
  /** Crecimiento del BPA frente al mismo periodo del año anterior. */
  epsGrowthYoY: number | null;
  /** Beta (volatilidad frente al mercado), si la fuente la trae. */
  beta: number | null;
  /** Precio con el que se calcularon los ratios, o `null` si todavía no hay cotización. */
  price: number | null;
  /** Momento de la cotización usada, en formato ISO 8601, o `null` si no hay. */
  asOf: string | null;
  /**
   * De dónde sale `price`: de la cotización (`quote`), del precio implícito del perfil de Finnhub
   * (`profile`, con `asOf` = cuándo se cargó el perfil; es lo que hay si la acción no se sigue) o
   * `null` si no hay ninguno: entonces los ratios que usan el precio (P/E, P/S, P/B, EV/EBITDA,
   * rendimientos) son `null` y los demás se calculan igual. Lo informa la API.
   */
  priceSource?: PriceSource | null;
}

/** Respuesta de `GET /instruments/:symbol/fundamentals`: estado de la carga, perfil y ratios. */
export interface FundamentalsOverview {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Estado de la carga de los fundamentales. */
  status: FundamentalsStatus;
  /** Motivo legible cuando el estado es `unavailable` o `error`. */
  message?: string;
  /** Perfil de la empresa, o `null` si todavía no hay. */
  profile: CompanyProfile | null;
  /** Ratios, o `null` si todavía no se pueden calcular. */
  ratios: FundamentalRatios | null;
  /** Última actualización de los datos, en formato ISO 8601, o `null` si nunca se han cargado. */
  updatedAt: string | null;
}

/** Resultados trimestrales de una empresa: uno ya presentado o la próxima fecha prevista. */
export interface EarningsReport {
  /** Año fiscal. */
  fiscalYear: number;
  /** Trimestre fiscal, de 1 a 4. */
  fiscalQuarter: number;
  /** Último día del trimestre, en formato `YYYY-MM-DD`. */
  periodEnd?: string;
  /** Día en que se presentan (o presentaron) los resultados, en formato `YYYY-MM-DD`. */
  reportDate?: string;
  /** BPA real, o `null` si todavía no se presentan. */
  epsActual: number | null;
  /** BPA estimado por los analistas, o `null` si no hay estimación. */
  epsEstimate: number | null;
  /** Ingresos reales, o `null` si todavía no se presentan. */
  revenueActual: number | null;
  /** Ingresos estimados por los analistas, o `null` si no hay estimación. */
  revenueEstimate: number | null;
}

/** Respuesta de `GET /instruments/:symbol/earnings`. */
export interface EarningsResponse {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Próximos resultados (todavía sin BPA real), o `null` si no hay fecha prevista. */
  next: EarningsReport | null;
  /** Resultados ya presentados, del más reciente al más antiguo. */
  history: EarningsReport[];
}

/** Recomendaciones de los analistas en un mes: cuántos recomiendan cada acción. */
export interface RecommendationTrend {
  /** Primer día del mes, en formato `YYYY-MM-DD`. */
  period: string;
  /** Analistas que recomiendan "compra fuerte". */
  strongBuy: number;
  /** Analistas que recomiendan "compra". */
  buy: number;
  /** Analistas que recomiendan "mantener". */
  hold: number;
  /** Analistas que recomiendan "venta". */
  sell: number;
  /** Analistas que recomiendan "venta fuerte". */
  strongSell: number;
}

/** Respuesta de `GET /instruments/:symbol/recommendations`. */
export interface RecommendationsResponse {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Recomendaciones por mes, del más reciente al más antiguo. */
  trends: RecommendationTrend[];
}

/**
 * Canal de Redis pub/sub por el que la API pide al worker que cargue (o recargue) los fundamentales
 * de una acción. El mensaje es un {@link FundamentalsRequest} en JSON.
 */
export const FUNDAMENTALS_REQUEST_CHANNEL = 'fundamentals-request';

/** Días tras los cuales los fundamentales de una acción se consideran viejos y se piden de nuevo. */
export const FUNDAMENTALS_STALE_DAYS = 7;

/** Motivo de una petición de carga: no hay datos (`missing`) o tienen más de siete días (`stale`). */
export type FundamentalsRequestReason = 'missing' | 'stale';

/** Mensaje que la API publica en {@link FUNDAMENTALS_REQUEST_CHANNEL}. */
export interface FundamentalsRequest {
  /** Símbolo de la acción cuyos fundamentales hay que cargar. */
  symbol: string;
  /** Por qué se pide la carga. */
  reason: FundamentalsRequestReason;
  /** Momento de la petición, en formato ISO 8601. */
  at: string;
}

/**
 * Indica si un instrumento de ese tipo tiene fundamentales. Solo las acciones presentan estados
 * financieros: los ETF, las divisas, las criptomonedas, etc. no.
 */
export function supportsFundamentals(type: InstrumentType): type is 'stock' {
  return type === 'stock';
}
