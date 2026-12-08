import type { BalanceItemKey, CashflowItemKey, IncomeItemKey } from '@invertir/shared';

/**
 * Mapeo de las partidas normalizadas a conceptos de la taxonomía `us-gaap` de la SEC.
 *
 * Cada partida tiene una lista ORDENADA de conceptos alternativos, porque cada empresa (y cada
 * época de una misma empresa) etiqueta sus cuentas con conceptos distintos. Reglas:
 *
 * - Las alternativas se resuelven POR PERIODO, no por empresa: para cada periodo se toma el primer
 *   concepto de la lista que tenga valor en ESE periodo. Así, NVIDIA usa un concepto de ingresos
 *   hasta 2022 y otro después, y su capex pasa de `PaymentsToAcquirePropertyPlantAndEquipment` a
 *   `PaymentsToAcquireProductiveAssets`, sin que ninguna lista tenga que "elegir" una época.
 * - El orden va del concepto más específico y habitual al más genérico. Un concepto más amplio no
 *   puede ir antes que uno más completo del mismo estado (por eso `Revenues`, el total, va antes
 *   que `RevenueFromContractWithCustomerExcludingAssessedTax`, que en Berkshire, Realty Income o
 *   Walmart es solo una parte de los ingresos).
 * - Una alternativa puede ser la SUMA de varias partes ({@link ConceptSum}) para las empresas que
 *   no declaran el total (AMD con la depreciación y la amortización, Microsoft con las ventas y la
 *   administración). Va después del agregado y la suma se hace por periodo, antes de restar.
 * - Si ningún concepto tiene valor, la partida queda en `null`: nunca se inventa. La única partida
 *   calculada por la plataforma es `freeCashFlow` (flujo operativo − capex); y los pasivos totales
 *   se calculan (activos − capital contable total) solo cuando la empresa no declara `Liabilities`
 *   (ver {@link LIABILITIES_FALLBACK}).
 * - Los importes salen en la divisa del informe; los conceptos por acción, en `<divisa>/shares`.
 *
 * Para añadir un concepto, ponlo en la lista de su partida en el lugar que le corresponda por
 * especificidad y añade a `test/normalize.test.ts` el caso real que lo motiva.
 */

/**
 * Una parte de una {@link ConceptSum}: una lista de conceptos alternativos de los que se toma UNO
 * en cada periodo.
 */
export interface ConceptPart {
  /** Conceptos alternativos de la parte. */
  concepts: readonly string[];
  /**
   * Cuál se toma cuando hay varios en el mismo periodo: el `first` de la lista (por defecto) o el
   * `largest` (cuando se solapan porque uno incluye al otro, el mayor es el más completo).
   */
  pick?: 'first' | 'largest';
  /** Si la parte puede faltar sin que falte la suma. Debe haber al menos una parte. */
  optional?: true;
}

/**
 * Una partida que algunas empresas no declaran como un total sino repartida en varios conceptos que
 * hay que SUMAR (por ejemplo, la depreciación y la amortización de AMD, o las ventas y las
 * generales y de administración de Microsoft). La suma se hace por periodo, ANTES de calcular
 * trimestres restando, porque el 10-K y los 10-Q de una empresa pueden etiquetar las partes con
 * conceptos distintos. Una suma solo existe en un periodo si tiene todas las partes no opcionales y
 * al menos una parte; no cuenta ningún concepto dos veces (cada parte toma un solo concepto).
 */
export interface ConceptSum {
  parts: readonly ConceptPart[];
}

/**
 * Una alternativa de una partida: un concepto, o una suma de partes. Las listas se recorren en
 * orden y gana la primera que tenga valor en el periodo: primero el agregado (el total), después la
 * suma de las partes, para no contar nada dos veces.
 */
export type ConceptSource = string | ConceptSum;

/** Nombres de concepto de una alternativa. */
export function conceptNames(source: ConceptSource): string[] {
  return typeof source === 'string' ? [source] : source.parts.flatMap((part) => part.concepts);
}

/** Conceptos de las partidas del estado de resultados (por periodo de tiempo). */
export const INCOME_CONCEPTS: Readonly<Record<IncomeItemKey, readonly ConceptSource[]>> = {
  revenue: [
    'Revenues',
    'RevenueFromContractWithCustomerExcludingAssessedTax',
    'RevenueFromContractWithCustomerIncludingAssessedTax',
    'SalesRevenueNet',
    // Bancos: ingresos netos de gastos por intereses (JPMorgan los usa en los trimestres).
    'RevenuesNetOfInterestExpense',
    'SalesRevenueGoodsNet',
    'SalesRevenueServicesNet',
    'RegulatedAndUnregulatedOperatingRevenue',
    'RealEstateRevenueNet',
  ],
  costOfRevenue: [
    'CostOfRevenue',
    'CostOfGoodsAndServicesSold',
    'CostOfGoodsSold',
    'CostOfServices',
    'CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization',
  ],
  grossProfit: ['GrossProfit'],
  researchAndDevelopment: [
    'ResearchAndDevelopmentExpense',
    'ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost',
  ],
  // Ventas, generales y administración: el agregado o, si la empresa presenta las ventas y el
  // marketing aparte de las generales y de administración (Microsoft, Accenture), su suma. Una
  // empresa con solo `GeneralAndAdministrativeExpense` (una inmobiliaria) declara solo esa parte.
  sellingGeneralAdmin: [
    'SellingGeneralAndAdministrativeExpense',
    {
      parts: [
        { concepts: ['SellingAndMarketingExpense'], optional: true },
        { concepts: ['GeneralAndAdministrativeExpense'], optional: true },
      ],
    },
  ],
  operatingIncome: ['OperatingIncomeLoss'],
  interestExpense: [
    'InterestExpense',
    'InterestExpenseNonoperating',
    'InterestExpenseDebt',
    'InterestAndDebtExpense',
    'InterestExpenseOperating',
  ],
  pretaxIncome: [
    'IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest',
    'IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments',
    'IncomeLossFromContinuingOperationsBeforeIncomeTaxesDomestic',
  ],
  incomeTax: ['IncomeTaxExpenseBenefit'],
  netIncome: [
    // Atribuible a los accionistas de la matriz (sin minoritarios).
    'NetIncomeLoss',
    'NetIncomeLossAvailableToCommonStockholdersBasic',
    'ProfitLoss',
  ],
  epsBasic: ['EarningsPerShareBasic'],
  epsDiluted: ['EarningsPerShareDiluted'],
  sharesDiluted: ['WeightedAverageNumberOfDilutedSharesOutstanding'],
};

/**
 * Promedio ponderado de acciones básicas. No es una partida de los contratos: solo sirve para
 * calcular el BPA básico de un trimestre que no trae su propio dato (el cuarto).
 */
export const BASIC_SHARES_CONCEPTS: readonly string[] = [
  'WeightedAverageNumberOfSharesOutstandingBasic',
];

/** Conceptos de las partidas del balance (datos puntuales, a la fecha de cierre del periodo). */
export const BALANCE_CONCEPTS: Readonly<Record<BalanceItemKey, readonly string[]>> = {
  cash: [
    'CashAndCashEquivalentsAtCarryingValue',
    // Bancos: efectivo y depósitos en bancos.
    'CashAndDueFromBanks',
    'CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents',
    'Cash',
  ],
  shortTermInvestments: [
    'MarketableSecuritiesCurrent',
    'ShortTermInvestments',
    // NVIDIA etiqueta así sus valores negociables desde finales de 2025.
    'DebtSecuritiesCurrent',
    'AvailableForSaleSecuritiesDebtSecuritiesCurrent',
    'DebtSecuritiesAvailableForSaleExcludingAccruedInterestCurrent',
    'OtherShortTermInvestments',
  ],
  receivables: [
    'AccountsReceivableNetCurrent',
    'ReceivablesNetCurrent',
    'AccountsAndOtherReceivablesNetCurrent',
    'AccountsReceivableNet',
  ],
  inventory: ['InventoryNet'],
  totalCurrentAssets: ['AssetsCurrent'],
  ppe: [
    'PropertyPlantAndEquipmentNet',
    'PropertyPlantAndEquipmentAndFinanceLeaseRightOfUseAssetAfterAccumulatedDepreciationAndAmortization',
    // Inmobiliarias (REIT): su activo fijo son los inmuebles.
    'RealEstateInvestmentPropertyNet',
  ],
  goodwill: ['Goodwill'],
  totalAssets: ['Assets'],
  accountsPayable: [
    'AccountsPayableCurrent',
    'AccountsPayableTradeCurrent',
    'AccountsPayableAndAccruedLiabilitiesCurrent',
  ],
  totalCurrentLiabilities: ['LiabilitiesCurrent'],
  // Deuda a largo plazo, SOLO la parte no corriente (la corriente va en `shortTermDebt`). Primero los
  // conceptos que ya son la parte no corriente. Los marcados en `LONG_TERM_DEBT_INCLUDING_CURRENT`
  // incluyen el vencimiento corriente: el normalizador se lo resta (ver ese conjunto).
  longTermDebt: [
    'LongTermDebtNoncurrent',
    // Deuda y arrendamientos financieros, después del vencimiento corriente (ExxonMobil, Accenture).
    'LongTermDebtAndCapitalLeaseObligations',
    'LongTermDebt',
    'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities',
    'LongTermNotesPayable',
    'SeniorLongTermNotes',
    'UnsecuredLongTermDebt',
    // Inmobiliarias (REIT): su balance no está clasificado en corriente y no corriente.
    'NotesPayable',
  ],
  // Deuda a corto plazo: primero el agregado `DebtCurrent` (deuda corriente total: porción corriente
  // de la deuda a largo plazo más préstamos a corto plazo). Si el periodo no lo trae, la suma de
  // las partes de `SHORT_TERM_DEBT_PARTS`; si no hay ninguna, `null` (no 0).
  shortTermDebt: ['DebtCurrent'],
  totalLiabilities: ['Liabilities'],
  // Capital contable de los accionistas de la matriz. Si la empresa solo declara el total con
  // minoritarios (AT&T, Rivian), el normalizador le resta `LIABILITIES_FALLBACK.minorityInterest`
  // para que la partida sea siempre el capital de la matriz (la utilidad neta que se le compara,
  // `NetIncomeLoss`, también es de la matriz).
  equity: [
    'StockholdersEquity',
    'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
  ],
  sharesOutstanding: ['CommonStockSharesOutstanding'],
};

/**
 * Pasivos totales calculados para las empresas que no declaran `Liabilities` (Walmart, Accenture):
 * activos totales − capital contable total − patrimonio temporal.
 *
 * - Capital contable total: `equityIncludingNoncontrolling`; si no existe, `StockholdersEquity` más
 *   los minoritarios (`MinorityInterest`, si existen).
 * - Patrimonio temporal (capital redimible, fuera del capital contable): el total
 *   `temporaryEquityTotal`; si no existe, la suma de `temporaryEquityParts` que existan.
 * - Si el resultado es negativo o mayor que los activos, no se usa (`null`).
 */
export const LIABILITIES_FALLBACK = {
  equityIncludingNoncontrolling: [
    'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
  ],
  parentEquity: ['StockholdersEquity'],
  minorityInterest: ['MinorityInterest'],
  temporaryEquityTotal: [
    'TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests',
  ],
  temporaryEquityParts: [
    'TemporaryEquityCarryingAmountAttributableToParent',
    'RedeemableNoncontrollingInterestEquityCarryingAmount',
  ],
} as const;

/**
 * Partes de la deuda a corto plazo, para los periodos en que la empresa no declara el agregado
 * `DebtCurrent`. Se suman las partes que existan, SIN CONTAR NADA DOS VECES:
 *
 * - `currentPortion`: vencimiento corriente de la deuda a largo plazo. `LongTermDebtCurrent` y, si
 *   no existe, `LongTermDebtAndCapitalLeaseObligationsCurrent` (Coca-Cola: 4 923 M). Este segundo
 *   solo se mira cuando falta el agregado `DebtCurrent`: en ExxonMobil (2009-2012) no es un
 *   subconjunto fiable de la deuda corriente (12 227 M frente a 2 787 M de `DebtCurrent`), pero ahí
 *   el agregado existe y manda.
 * - `borrowings`: préstamos a corto plazo; se toma el PRIMER concepto que exista, no la suma,
 *   porque se solapan: `ShortTermBorrowings` es el total y el papel comercial (`CommercialPaper`)
 *   una parte (en Walmart y Microsoft valen lo mismo; en JPMorgan el papel comercial más
 *   `OtherShortTermBorrowings` dan el total).
 *
 * No entran los arrendamientos (financieros ni operativos), con lo que la deuda es la financiera.
 * Con `DebtCurrent` presente no se suma nada más: ya incluye el papel comercial (Accenture) y el
 * vencimiento corriente (NVIDIA, ExxonMobil).
 */
export const SHORT_TERM_DEBT_PARTS = {
  currentPortion: ['LongTermDebtCurrent', 'LongTermDebtAndCapitalLeaseObligationsCurrent'],
  borrowings: [
    'ShortTermBorrowings',
    'CommercialPaper',
    'ShortTermBankLoansAndNotesPayable',
    'OtherShortTermBorrowings',
    'NotesPayableCurrent',
    'LinesOfCreditCurrent',
    // Coca-Cola: "préstamos y documentos por pagar" (73 M frente a 36 623 M de deuda a largo plazo).
    'NotesAndLoansPayable',
  ],
} as const;

/**
 * Conceptos de `longTermDebt` que incluyen el vencimiento corriente. Cuando una empresa declara uno
 * de ellos (y no la parte no corriente) y declara también `LongTermDebtCurrent`, se le resta, para
 * que `longTermDebt` y `shortTermDebt` no cuenten dos veces la misma deuda. Sin ese dato, se deja
 * el total: la deuda corriente en ese periodo es la que declare `shortTermDebt`, sin solapes.
 */
export const LONG_TERM_DEBT_INCLUDING_CURRENT: ReadonlySet<string> = new Set([
  'LongTermDebt',
  'LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities',
  'LongTermNotesPayable',
  'SeniorLongTermNotes',
  'UnsecuredLongTermDebt',
  'NotesPayable',
]);

/**
 * Acciones en circulación de la portada del informe (`dei:EntityCommonStockSharesOutstanding`), a
 * la fecha de la portada (semanas después del cierre). Solo se usa cuando el balance no declara
 * `CommonStockSharesOutstanding` en ese cierre, y se descarta si no concuerda con el promedio de
 * acciones del periodo (las empresas con varias clases de acciones declaran una sola clase).
 */
export const DEI_SHARES_CONCEPT = 'EntityCommonStockSharesOutstanding';

/** Conceptos de las partidas del flujo de efectivo (por periodo de tiempo; `freeCashFlow` se calcula). */
export const CASHFLOW_CONCEPTS: Readonly<
  Record<Exclude<CashflowItemKey, 'freeCashFlow'>, readonly ConceptSource[]>
> = {
  operatingCashFlow: [
    'NetCashProvidedByUsedInOperatingActivities',
    'NetCashProvidedByUsedInOperatingActivitiesContinuingOperations',
  ],
  // Se declara como salida de dinero; el normalizador la deja como magnitud positiva.
  // Inversión en activos fijos: la compra de inmuebles, planta y equipo más, si la empresa la declara
  // aparte, la de equipo que arrienda a terceros (Caterpillar: 2 821 M + 1 465 M en 2025).
  capex: [
    {
      parts: [
        {
          concepts: [
            'PaymentsToAcquirePropertyPlantAndEquipment',
            'PaymentsToAcquireProductiveAssets',
            // Inmobiliarias (REIT): mejoras de capital de sus inmuebles (no incluye adquisiciones).
            'PaymentsForCapitalImprovements',
            'PaymentsToAcquireOtherPropertyPlantAndEquipment',
          ],
        },
        { concepts: ['PaymentsToAcquireEquipmentOnLease'], optional: true },
      ],
    },
  ],
  // Depreciación y amortización: el agregado o, si la empresa la reparte, la suma de la parte de
  // depreciación y la de amortización (AMD, Microsoft, Accenture):
  // - Depreciación: `OtherDepreciationAndAmortization` y `Depreciation` se solapan según la empresa
  //   (en AMD el primero incluye al segundo; en Accenture es un resto de 7 M frente a 581 M): se
  //   toma el mayor. Si no hay ninguno de los dos, no hay suma (la amortización sola sería parcial).
  // - Amortización de intangibles: `AdjustmentForAmortization` (la línea del flujo de efectivo de
  //   AMD en el 10-K) y, si no, `AmortizationOfIntangibleAssets` (la de sus 10-Q; en el 10-K es la
  //   cifra redondeada de la nota). Opcional: una empresa sin intangibles declara solo la depreciación.
  depreciationAmortization: [
    'DepreciationDepletionAndAmortization',
    'DepreciationAndAmortization',
    'DepreciationAmortizationAndAccretionNet',
    'DepreciationAmortizationAndOther',
    {
      parts: [
        { concepts: ['OtherDepreciationAndAmortization', 'Depreciation'], pick: 'largest' },
        {
          concepts: ['AdjustmentForAmortization', 'AmortizationOfIntangibleAssets'],
          optional: true,
        },
      ],
    },
  ],
  dividendsPaid: [
    'PaymentsOfDividends',
    'PaymentsOfDividendsCommonStock',
    'PaymentsOfOrdinaryDividends',
  ],
  buybacks: ['PaymentsForRepurchaseOfCommonStock'],
  investingCashFlow: [
    'NetCashProvidedByUsedInInvestingActivities',
    'NetCashProvidedByUsedInInvestingActivitiesContinuingOperations',
  ],
  financingCashFlow: [
    'NetCashProvidedByUsedInFinancingActivities',
    'NetCashProvidedByUsedInFinancingActivitiesContinuingOperations',
  ],
  // Dividendo declarado por acción; si la empresa solo informa el pagado, ese.
  dividendPerShare: [
    'CommonStockDividendsPerShareDeclared',
    'CommonStockDividendsPerShareCashPaid',
  ],
};

/**
 * Partidas que la plataforma guarda como magnitud POSITIVA (gastos y salidas de dinero), según el
 * contrato de `@invertir/shared`. La SEC las declara casi siempre positivas ("pagos de...", gastos),
 * pero algunas empresas las declaran con signo negativo por error: el normalizador toma el valor
 * absoluto de cada dato del informe. Los cálculos posteriores (un T4 restando acumulados) conservan
 * el signo que resulte: un T4 negativo es una corrección real, no un error de signo.
 */
export const POSITIVE_MAGNITUDE_ITEMS: ReadonlySet<string> = new Set([
  'costOfRevenue',
  'interestExpense',
  'capex',
  'dividendsPaid',
  'buybacks',
]);

/** Todos los conceptos `us-gaap` que lee el normalizador (sirve para recortar fixtures). */
export function allConceptNames(): string[] {
  const names = new Set<string>();
  const add = (sources: readonly ConceptSource[]) => {
    for (const source of sources) for (const name of conceptNames(source)) names.add(name);
  };
  for (const list of Object.values(INCOME_CONCEPTS)) add(list);
  for (const list of Object.values(BALANCE_CONCEPTS)) add(list);
  for (const list of Object.values(CASHFLOW_CONCEPTS)) add(list);
  add(BASIC_SHARES_CONCEPTS);
  for (const list of Object.values(LIABILITIES_FALLBACK)) add(list);
  for (const list of Object.values(SHORT_TERM_DEBT_PARTS)) add(list);
  return [...names];
}
