import type { PeriodType, StatementType } from '@invertir/shared';
import { instrumentHref } from '@/lib/links';

/** Valores de `?estado=` en la URL y el estado financiero que representan. */
export const STATEMENT_PARAMS = {
  resultados: 'income',
  balance: 'balance',
  flujo: 'cashflow',
} as const satisfies Record<string, StatementType>;

/** Valores de `?periodo=` en la URL y el periodo que representan. */
export const PERIOD_PARAMS = {
  anual: 'annual',
  trimestral: 'quarter',
} as const satisfies Record<string, PeriodType>;

/** Texto de cada estado en el selector. */
export const STATEMENT_LABELS: Readonly<Record<StatementType, string>> = {
  income: 'Resultados',
  balance: 'Balance',
  cashflow: 'Flujo de efectivo',
};

/** Texto de cada periodo en el selector. */
export const PERIOD_LABELS: Readonly<Record<PeriodType, string>> = {
  annual: 'Anual',
  quarter: 'Trimestral',
};

export const DEFAULT_STATEMENT: StatementType = 'income';
export const DEFAULT_PERIOD: PeriodType = 'annual';

const statementParam = (statement: StatementType): keyof typeof STATEMENT_PARAMS =>
  (Object.keys(STATEMENT_PARAMS) as Array<keyof typeof STATEMENT_PARAMS>).find(
    (key) => STATEMENT_PARAMS[key] === statement,
  ) ?? 'resultados';

const periodParam = (period: PeriodType): keyof typeof PERIOD_PARAMS =>
  period === 'quarter' ? 'trimestral' : 'anual';

export type RawSearchParams = Record<string, string | string[] | undefined>;

/** Lee un periodo de la URL: sin valor, anual; con un valor inválido, anual y `invalid`. */
export function parsePeriod(raw: string | string[] | undefined): {
  period: PeriodType;
  invalid: boolean;
} {
  if (raw === undefined) return { period: DEFAULT_PERIOD, invalid: false };
  if (typeof raw === 'string' && Object.hasOwn(PERIOD_PARAMS, raw)) {
    return { period: PERIOD_PARAMS[raw as keyof typeof PERIOD_PARAMS], invalid: false };
  }
  return { period: DEFAULT_PERIOD, invalid: true };
}

export interface FinanceParams {
  statement: StatementType;
  period: PeriodType;
  /** Algún parámetro de la URL no era válido y se usó el valor por defecto. */
  invalid: boolean;
}

/** Lee `?estado=` y `?periodo=` de la URL de Finanzas. */
export function parseFinanceParams(raw: RawSearchParams): FinanceParams {
  const { period, invalid: periodInvalid } = parsePeriod(raw.periodo);
  let statement = DEFAULT_STATEMENT;
  let statementInvalid = false;
  const rawStatement = raw.estado;
  if (rawStatement !== undefined) {
    if (typeof rawStatement === 'string' && Object.hasOwn(STATEMENT_PARAMS, rawStatement)) {
      statement = STATEMENT_PARAMS[rawStatement as keyof typeof STATEMENT_PARAMS];
    } else {
      statementInvalid = true;
    }
  }
  return { statement, period, invalid: periodInvalid || statementInvalid };
}

/** Ruta de una pestaña de fundamentales con sus parámetros (los valores por defecto no se escriben). */
function tabHref(
  symbol: string,
  tab: 'finanzas' | 'ratios',
  params: Array<[string, string | null]>,
): string {
  const query = params
    .filter((entry): entry is [string, string] => entry[1] !== null)
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  return `${instrumentHref(symbol, tab)}${query ? `?${query}` : ''}`;
}

/** Dirección de Finanzas con un estado y un periodo. */
export function financeHref(symbol: string, { statement, period }: Omit<FinanceParams, 'invalid'>) {
  return tabHref(symbol, 'finanzas', [
    ['estado', statement === DEFAULT_STATEMENT ? null : statementParam(statement)],
    ['periodo', period === DEFAULT_PERIOD ? null : periodParam(period)],
  ]);
}

/** Dirección de Ratios con un periodo para los gráficos de evolución. */
export function ratiosHref(symbol: string, period: PeriodType) {
  return tabHref(symbol, 'ratios', [
    ['periodo', period === DEFAULT_PERIOD ? null : periodParam(period)],
  ]);
}
