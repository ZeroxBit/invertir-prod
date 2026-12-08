import type {
  BalanceValues,
  FinancialStatementRow,
  FiscalPeriod,
  FundamentalRatios,
  PeriodType,
} from '@invertir/shared';

/**
 * Cálculo de ratios financieros. Son funciones puras: reciben los estados normalizados (de
 * `normalizeFacts`, del más reciente al más antiguo) y, para los múltiplos, la última cotización.
 *
 * Convenciones (las de `FundamentalRatios`): los porcentajes son fracciones (`0,25` es 25 %), los
 * múltiplos son "veces" y un ratio que no se puede calcular es `null`. Nunca se devuelve `NaN` ni
 * `Infinity`.
 */

/** Cuántos días separan los cierres de dos trimestres consecutivos (13 semanas; 52/53 semanas incluidas). */
const QUARTER_GAP_DAYS = { min: 70, max: 115 } as const;

const MS_PER_DAY = 86_400_000;

/** Número de trimestres de un TTM. */
const TTM_QUARTERS = 4;

/** Partidas sumadas en el TTM (resultados y flujo de efectivo; las demás no se suman). */
const TTM_INCOME_KEYS = [
  'revenue',
  'costOfRevenue',
  'grossProfit',
  'operatingIncome',
  'pretaxIncome',
  'netIncome',
  'epsBasic',
  'epsDiluted',
] as const;
const TTM_CASHFLOW_KEYS = [
  'operatingCashFlow',
  'capex',
  'depreciationAmortization',
  'dividendsPaid',
  'buybacks',
  'dividendPerShare',
] as const;

type TtmIncomeKey = (typeof TTM_INCOME_KEYS)[number];
type TtmCashflowKey = (typeof TTM_CASHFLOW_KEYS)[number];

/**
 * Cifras de los últimos doce meses (TTM) y qué periodos las componen.
 *
 * - `quarters`: suma de los últimos cuatro trimestres consecutivos.
 * - `annual`: no hay cuatro trimestres consecutivos; se usa el último año (documentado, no es TTM).
 *
 * Una partida es `null` si falta en alguno de los periodos que se suman.
 */
export interface TtmFigures {
  /** Con qué periodos se calculó. */
  basis: 'quarters' | 'annual';
  /** Fin del periodo más reciente (`YYYY-MM-DD`). */
  periodEnd: string;
  /** Resultados sumados. */
  income: Record<TtmIncomeKey, number | null>;
  /** Flujo de efectivo sumado, y el flujo de caja libre (flujo operativo − capex). */
  cashflow: Record<TtmCashflowKey | 'freeCashFlow', number | null>;
  /** Filas que componen las cifras (las más recientes primero). */
  rows: readonly FinancialStatementRow[];
}

function byPeriodEndDesc(a: FinancialStatementRow, b: FinancialStatementRow): number {
  return a.periodEnd < b.periodEnd ? 1 : a.periodEnd > b.periodEnd ? -1 : 0;
}

function dayOf(periodEnd: string): number {
  return Date.parse(`${periodEnd}T00:00:00Z`) / MS_PER_DAY;
}

/** Divide con la convención de los ratios: `null` si falta un dato o el denominador no es positivo. */
function ratio(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
): number | null {
  if (typeof numerator !== 'number' || typeof denominator !== 'number') return null;
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null;
  const value = numerator / denominator;
  return Number.isFinite(value) ? value : null;
}

/**
 * Utilidad bruta: la que declara la empresa o, si no la declara pero sí el costo de ventas (Walmart,
 * Accenture, Pfizer, Caterpillar), ingresos − costo de ventas. Solo se usa para el margen bruto; los
 * estados no guardan una utilidad bruta que la empresa no declara.
 */
function grossProfitOf(income: {
  revenue: number | null;
  costOfRevenue: number | null;
  grossProfit: number | null;
}): number | null {
  if (income.grossProfit !== null) return income.grossProfit;
  return income.revenue !== null && income.costOfRevenue !== null
    ? income.revenue - income.costOfRevenue
    : null;
}

/** `true` si alguna de las filas tiene un capital contable que no es positivo. */
function hasNonPositiveEquity(rows: readonly FinancialStatementRow[]): boolean {
  return rows.some((row) => typeof row.balance.equity === 'number' && row.balance.equity <= 0);
}

function sumOrNull(values: readonly (number | null | undefined)[]): number | null {
  let total = 0;
  for (const value of values) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    total += value;
  }
  return total;
}

function averageOrNull(values: readonly (number | null | undefined)[]): number | null {
  const total = sumOrNull(values);
  return total === null || values.length === 0 ? null : total / values.length;
}

/** `true` si las filas (de la más reciente a la más antigua) son trimestres consecutivos. */
function areConsecutiveQuarters(rows: readonly FinancialStatementRow[]): boolean {
  for (let i = 0; i + 1 < rows.length; i++) {
    const gap =
      dayOf((rows[i] as FinancialStatementRow).periodEnd) -
      dayOf((rows[i + 1] as FinancialStatementRow).periodEnd);
    if (!(gap >= QUARTER_GAP_DAYS.min && gap <= QUARTER_GAP_DAYS.max)) return false;
  }
  return true;
}

function buildFigures(
  basis: TtmFigures['basis'],
  rows: readonly FinancialStatementRow[],
): TtmFigures {
  const income = {} as TtmFigures['income'];
  for (const key of TTM_INCOME_KEYS) income[key] = sumOrNull(rows.map((row) => row.income[key]));
  const cashflow = {} as TtmFigures['cashflow'];
  for (const key of TTM_CASHFLOW_KEYS)
    cashflow[key] = sumOrNull(rows.map((row) => row.cashflow[key]));
  cashflow.freeCashFlow =
    cashflow.operatingCashFlow !== null && cashflow.capex !== null
      ? cashflow.operatingCashFlow - cashflow.capex
      : null;
  return { basis, periodEnd: (rows[0] as FinancialStatementRow).periodEnd, income, cashflow, rows };
}

/**
 * Cifras de los últimos doce meses.
 *
 * Suma los 4 trimestres más recientes si son consecutivos; si faltan (o hay un hueco), usa el
 * último año (`basis: 'annual'`). `years` retrocede ese número de años: `years = 1` da el TTM de
 * un año antes (los 4 trimestres anteriores, o el año anterior), para los crecimientos.
 *
 * @returns `null` si no hay ni cuatro trimestres consecutivos ni un año.
 */
export function computeTtm(
  annual: readonly FinancialStatementRow[],
  quarter: readonly FinancialStatementRow[],
  years = 0,
): TtmFigures | null {
  const quarters = [...quarter].sort(byPeriodEndDesc);
  const window = quarters.slice(years * TTM_QUARTERS, (years + 1) * TTM_QUARTERS);
  if (window.length === TTM_QUARTERS && areConsecutiveQuarters(window)) {
    return buildFigures('quarters', window);
  }
  const year = [...annual].sort(byPeriodEndDesc)[years];
  return year ? buildFigures('annual', [year]) : null;
}

/** Fila más reciente por fecha de cierre entre el último trimestre y el último año. */
function latestBalanceRow(
  annual: readonly FinancialStatementRow[],
  quarter: readonly FinancialStatementRow[],
): FinancialStatementRow | undefined {
  const latest = [...annual, ...quarter].sort(byPeriodEndDesc);
  return latest[0];
}

/**
 * Promedio de un dato del balance en los cierres de los periodos de las cifras TTM (los cuatro
 * trimestres, o el año y el anterior si la base es anual). Si falta alguno de esos datos, el del
 * último cierre.
 */
function averageBalance(
  ttm: TtmFigures,
  annual: readonly FinancialStatementRow[],
  pick: (row: FinancialStatementRow) => number | null | undefined,
): number | null {
  const rows = ttm.basis === 'quarters' ? ttm.rows : [...annual].sort(byPeriodEndDesc).slice(0, 2);
  const latest = pick(ttm.rows[0] as FinancialStatementRow);
  const average = rows.length > 1 ? averageOrNull(rows.map(pick)) : null;
  return average ?? latest ?? null;
}

/**
 * Deuda financiera total de un balance: deuda a corto plazo + deuda a largo plazo (la parte no
 * corriente). Si solo existe una de las dos, esa (la otra no se declara: el dato falta, no es cero);
 * si no existe ninguna, `null`. No incluye arrendamientos.
 */
export function totalDebt(
  balance: Pick<BalanceValues, 'shortTermDebt' | 'longTermDebt'>,
): number | null {
  const short = balance.shortTermDebt;
  const long = balance.longTermDebt;
  const parts = [short, long].filter((value): value is number => typeof value === 'number');
  return parts.length === 0 ? null : parts.reduce((total, value) => total + value, 0);
}

/** Datos para {@link computeRatios}. */
export interface ComputeRatiosInput {
  /** Años, del más reciente al más antiguo. */
  annual: readonly FinancialStatementRow[];
  /** Trimestres (con el cuarto calculado), del más reciente al más antiguo. */
  quarter: readonly FinancialStatementRow[];
  /** Última cotización, o `null`/ausente si todavía no hay. Sin precio no hay P/E ni rendimiento por dividendo. */
  price?: number | null;
  /** Acciones en circulación (Finnhub); por defecto, las del último balance. */
  sharesOutstanding?: number | null;
  /** Capitalización de mercado en la divisa (Finnhub); por defecto, precio × acciones. */
  marketCap?: number | null;
  /** Beta, si la fuente la trae. */
  beta?: number | null;
  /** Momento de la cotización (ISO 8601), si se conoce. */
  asOf?: string | Date | null;
}

/**
 * Calcula los ratios de una acción con sus estados financieros y la última cotización.
 *
 * - **TTM**: los ingresos y los flujos son la suma de los 4 últimos trimestres consecutivos; si
 *   faltan, se usa el último año (ver {@link computeTtm}). El BPA es la suma del BPA de esos trimestres.
 * - **Balance**: el del último cierre (trimestre o año, el más reciente).
 * - **P/E** = precio / BPA diluido TTM, solo con BPA positivo. **P/S** = capitalización / ingresos.
 *   **P/B** = capitalización / capital contable. Con capital contable negativo: P/B, ROE y
 *   deuda/capital son `null`.
 * - **Valor empresa (EV)** = capitalización + deuda total ({@link totalDebt}) − (efectivo +
 *   inversiones a corto plazo; sin inversiones declaradas, solo el efectivo). **EV/EBITDA** con EBITDA = utilidad
 *   operativa + depreciación y amortización.
 * - **ROE** y **ROA** = utilidad neta TTM / promedio del capital contable (o de los activos) en los
 *   cierres de los 4 trimestres (en base anual, promedio de los dos últimos años). Si alguno de los
 *   capitales del promedio no es positivo, el ROE es `null`: promediar un capital negativo con uno
 *   positivo deja un divisor cercano a cero y un ROE sin sentido (AMD 2016: -800 %).
 * - **Margen bruto** = utilidad bruta / ingresos; si la empresa no declara la utilidad bruta pero sí
 *   el costo de ventas (Walmart, Accenture, Pfizer, Caterpillar), (ingresos − costo de ventas) /
 *   ingresos.
 * - **Deuda/capital** = deuda total ({@link totalDebt}) / capital contable. **Liquidez** = activos circulantes /
 *   pasivos circulantes.
 * - **Rendimiento del flujo de caja libre** = flujo de caja libre TTM / capitalización. **Dividendo**
 *   = dividendo por acción TTM / precio. **Pago** = dividendos pagados TTM / utilidad neta TTM.
 * - **Crecimiento**: ingresos y BPA TTM frente al TTM de un año antes (el BPA, solo si el anterior
 *   era positivo).
 */
export function computeRatios(input: ComputeRatiosInput): FundamentalRatios {
  const { annual, quarter } = input;
  const price = typeof input.price === 'number' && input.price > 0 ? input.price : null;
  const ttm = computeTtm(annual, quarter);
  const empty: FundamentalRatios = {
    pe: null,
    ps: null,
    pb: null,
    evEbitda: null,
    grossMargin: null,
    operatingMargin: null,
    netMargin: null,
    roe: null,
    roa: null,
    debtToEquity: null,
    currentRatio: null,
    freeCashFlowYield: null,
    dividendYield: null,
    payoutRatio: null,
    revenueGrowthYoY: null,
    epsGrowthYoY: null,
    beta: typeof input.beta === 'number' && Number.isFinite(input.beta) ? input.beta : null,
    price,
    asOf: toIso(input.asOf),
  };
  if (!ttm) return empty;

  const balanceRow = latestBalanceRow(annual, quarter);
  const balance = balanceRow?.balance;

  const equity = balance?.equity ?? null;
  const positiveEquity = typeof equity === 'number' && equity > 0 ? equity : null;

  const shares = input.sharesOutstanding ?? balance?.sharesOutstanding ?? null;
  const marketCap =
    typeof input.marketCap === 'number' && input.marketCap > 0
      ? input.marketCap
      : price !== null && typeof shares === 'number' && shares > 0
        ? price * shares
        : null;

  const revenue = ttm.income.revenue;
  const netIncome = ttm.income.netIncome;
  const eps = ttm.income.epsDiluted ?? ttm.income.epsBasic;

  const cash = balance?.cash;
  const debt = balance ? totalDebt(balance) : null;
  const enterpriseValue =
    marketCap !== null && typeof debt === 'number' && typeof cash === 'number'
      ? marketCap + debt - (cash + (balance?.shortTermInvestments ?? 0))
      : null;
  const ebitda =
    ttm.income.operatingIncome !== null && ttm.cashflow.depreciationAmortization !== null
      ? ttm.income.operatingIncome + ttm.cashflow.depreciationAmortization
      : null;

  const averageEquity = averageBalance(ttm, annual, (row) => row.balance.equity);
  // El ROE promedia el capital de los cierres: si alguno no es positivo, el promedio no significa nada.
  const equityRows =
    ttm.basis === 'quarters' ? ttm.rows : [...annual].sort(byPeriodEndDesc).slice(0, 2);
  const roeEquity =
    positiveEquity !== null && !hasNonPositiveEquity(equityRows) ? averageEquity : null;
  const averageAssets = averageBalance(ttm, annual, (row) => row.balance.totalAssets);

  const previous = computeTtm(annual, quarter, 1);
  const previousEps = previous ? (previous.income.epsDiluted ?? previous.income.epsBasic) : null;
  // Los dos TTM deben tener la misma base para que el crecimiento compare lo mismo.
  const comparable = previous !== null && previous.basis === ttm.basis;

  return {
    ...empty,
    pe: eps !== null && eps > 0 && price !== null ? price / eps : null,
    ps: ratio(marketCap, revenue),
    pb: ratio(marketCap, positiveEquity),
    evEbitda: ratio(enterpriseValue, ebitda),
    grossMargin: ratio(grossProfitOf(ttm.income), revenue),
    operatingMargin: ratio(ttm.income.operatingIncome, revenue),
    netMargin: ratio(netIncome, revenue),
    roe: ratio(netIncome, roeEquity),
    roa: ratio(netIncome, averageAssets),
    debtToEquity: ratio(debt, positiveEquity),
    currentRatio: ratio(balance?.totalCurrentAssets, balance?.totalCurrentLiabilities),
    freeCashFlowYield: ratio(ttm.cashflow.freeCashFlow, marketCap),
    dividendYield:
      price !== null && ttm.cashflow.dividendPerShare !== null && ttm.cashflow.dividendPerShare >= 0
        ? ttm.cashflow.dividendPerShare / price
        : null,
    payoutRatio: ratio(ttm.cashflow.dividendsPaid, netIncome),
    revenueGrowthYoY:
      comparable && revenue !== null ? growth(revenue, previous.income.revenue) : null,
    epsGrowthYoY: comparable && eps !== null ? growth(eps, previousEps) : null,
  };
}

/** Crecimiento `actual / anterior − 1`; `null` si falta un dato o el anterior no es positivo. */
function growth(current: number, previous: number | null | undefined): number | null {
  if (typeof previous !== 'number' || !Number.isFinite(previous) || previous <= 0) return null;
  const value = current / previous - 1;
  return Number.isFinite(value) ? value : null;
}

function toIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Ratios de un periodo para los gráficos de evolución (no dependen de la cotización). */
export interface RatiosHistoryPoint {
  /** Fin del periodo (`YYYY-MM-DD`). */
  periodEnd: string;
  /** Año fiscal. */
  fiscalYear: number;
  /** `FY` o `Q1` a `Q4`. */
  fiscalPeriod: FiscalPeriod;
  /** Utilidad bruta (o ingresos − costo de ventas, si no se declara) / ingresos del periodo. */
  grossMargin: number | null;
  /** Utilidad operativa / ingresos del periodo. */
  operatingMargin: number | null;
  /** Utilidad neta / ingresos del periodo. */
  netMargin: number | null;
  /**
   * Utilidad neta (del año, o de los 4 trimestres hasta ese) / promedio del capital contable;
   * `null` si alguno de los capitales promediados no es positivo.
   */
  roe: number | null;
  /** Utilidad neta (del año, o de los 4 trimestres hasta ese) / promedio de los activos. */
  roa: number | null;
  /** Deuda total (corto + largo plazo) / capital contable al cierre. */
  debtToEquity: number | null;
  /** Activos circulantes / pasivos circulantes al cierre. */
  currentRatio: number | null;
}

/**
 * Ratios de cada periodo, para los gráficos. Salen en el mismo orden que `rows` (del más reciente al
 * más antiguo) y no usan la cotización: márgenes, ROE, ROA, deuda/capital y liquidez.
 *
 * - Márgenes: del propio periodo (un trimestre es solo ese trimestre).
 * - ROE y ROA: para no mezclar estacionalidad, anualizados con el año (o, en trimestres, con los 4
 *   trimestres que terminan en ese). En años: utilidad neta / promedio del cierre del año y del
 *   anterior (o solo el cierre si no hay el anterior). En trimestres: utilidad neta de los 4
 *   trimestres / promedio de sus 4 cierres; `null` si no hay 4 trimestres consecutivos.
 * - Con capital contable negativo, ROE y deuda/capital son `null`.
 */
export function computeRatiosHistory(
  rows: readonly FinancialStatementRow[],
  periodType: PeriodType,
): RatiosHistoryPoint[] {
  const sorted = [...rows].sort(byPeriodEndDesc);
  return sorted.map((row, index) => {
    const revenue = row.income.revenue;
    const equity = row.balance.equity;
    const positiveEquity = typeof equity === 'number' && equity > 0 ? equity : null;

    let netIncome: number | null;
    let averageEquity: number | null;
    let averageAssets: number | null;
    let equityRows: readonly FinancialStatementRow[];
    if (periodType === 'annual') {
      const prior = sorted[index + 1];
      const pair = prior ? [row, prior] : [row];
      equityRows = pair;
      netIncome = row.income.netIncome;
      averageEquity = averageOrNull(pair.map((r) => r.balance.equity)) ?? equity;
      averageAssets =
        averageOrNull(pair.map((r) => r.balance.totalAssets)) ?? row.balance.totalAssets;
    } else {
      const window = sorted.slice(index, index + TTM_QUARTERS);
      const complete = window.length === TTM_QUARTERS && areConsecutiveQuarters(window);
      equityRows = complete ? window : [row];
      netIncome = complete ? sumOrNull(window.map((r) => r.income.netIncome)) : null;
      averageEquity = complete ? averageOrNull(window.map((r) => r.balance.equity)) : null;
      averageAssets = complete ? averageOrNull(window.map((r) => r.balance.totalAssets)) : null;
    }

    return {
      periodEnd: row.periodEnd,
      fiscalYear: row.fiscalYear,
      fiscalPeriod: row.fiscalPeriod,
      grossMargin: ratio(grossProfitOf(row.income), revenue),
      operatingMargin: ratio(row.income.operatingIncome, revenue),
      netMargin: ratio(row.income.netIncome, revenue),
      roe:
        positiveEquity !== null && !hasNonPositiveEquity(equityRows)
          ? ratio(netIncome, averageEquity)
          : null,
      roa: ratio(netIncome, averageAssets),
      debtToEquity: ratio(totalDebt(row.balance), positiveEquity),
      currentRatio: ratio(row.balance.totalCurrentAssets, row.balance.totalCurrentLiabilities),
    };
  });
}
