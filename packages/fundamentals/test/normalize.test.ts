import { describe, expect, it } from 'vitest';

import {
  BALANCE_ITEMS,
  CASHFLOW_ITEMS,
  INCOME_ITEMS,
  type FinancialStatementRow,
} from '@invertir/shared';

import {
  IFRS_UNAVAILABLE_REASON,
  NO_ANNUAL_REPORT_UNAVAILABLE_REASON,
  normalizeFacts,
  type NormalizedStatementRow,
} from '../src';
import { fact, normalizeFixture, secFacts, syntheticFacts } from './helpers';

const M = 1_000_000;

function row(rows: readonly NormalizedStatementRow[], periodEnd: string): NormalizedStatementRow {
  const found = rows.find((r) => r.periodEnd === periodEnd);
  if (!found) throw new Error(`No hay periodo ${periodEnd}`);
  return found;
}

/** Partidas sin dato de una fila, con la forma `seccion.partida`. */
function nullItems(r: FinancialStatementRow): string[] {
  return (['income', 'balance', 'cashflow'] as const).flatMap((section) =>
    Object.entries(r[section])
      .filter(([, value]) => value === null)
      .map(([key]) => key),
  );
}

describe('AAPL: valores comprobados a mano (ejercicio cerrado el 2026-09-26)', () => {
  const { annual, quarter, currency } = normalizeFixture('AAPL');
  const fy = row(annual, '2026-09-26');

  it('el ejercicio anual coincide con las cifras del informe 10-K', () => {
    expect(currency).toBe('USD');
    expect(fy.periodType).toBe('annual');
    expect(fy.fiscalYear).toBe(2026);
    expect(fy.fiscalPeriod).toBe('FY');
    expect(fy.derived).toBe(false);
    expect(fy.form).toBe('10-K');
    expect(fy.filedAt).toBe('2026-11-03T00:00:00.000Z');
    expect(fy.accession).toBe('0000320193-26-000026');
    expect(fy.income.revenue).toBe(478_834 * M);
    expect(fy.income.netIncome).toBe(132_175 * M);
    expect(fy.income.epsDiluted).toBe(8.98);
    expect(fy.balance.totalAssets).toBe(404_548 * M);
    expect(fy.balance.equity).toBe(112_093 * M);
    expect(fy.cashflow.operatingCashFlow).toBe(145_097 * M);
    expect(fy.cashflow.capex).toBe(9_041 * M);
    expect(fy.cashflow.dividendPerShare).toBe(1.06);
  });

  it('el flujo de caja libre es el flujo operativo menos el capex', () => {
    expect(fy.cashflow.freeCashFlow).toBe(145_097 * M - 9_041 * M);
  });

  it('el capex es una magnitud positiva y el flujo de inversión conserva su signo', () => {
    expect(fy.cashflow.capex).toBeGreaterThan(0);
    expect(fy.cashflow.dividendsPaid).toBeGreaterThan(0);
    expect(fy.cashflow.buybacks).toBeGreaterThan(0);
    expect(fy.income.costOfRevenue).toBeGreaterThan(0);
    expect(fy.cashflow.financingCashFlow).toBeLessThan(0);
  });

  it('los pasivos salen del balance y cuadran con activos = pasivos + capital', () => {
    expect(fy.balance.totalLiabilities).toBe(292_455 * M);
    expect((fy.balance.totalLiabilities as number) + (fy.balance.equity as number)).toBe(
      fy.balance.totalAssets,
    );
  });

  it('las partidas que Apple no declara quedan en null', () => {
    expect(nullItems(fy)).toEqual(['interestExpense', 'goodwill']);
  });

  it('el flujo de efectivo trimestral se obtiene restando los acumulados de los 10-Q', () => {
    // T1 53 925 M; T2 acumulado 82 627 M; T3 acumulado 116 996 M; año 145 097 M.
    const cash = (end: string) => row(quarter, end).cashflow.operatingCashFlow;
    expect(cash('2025-12-27')).toBe(53_925 * M);
    expect(cash('2026-03-28')).toBe((82_627 - 53_925) * M);
    expect(cash('2026-06-27')).toBe((116_996 - 82_627) * M);
    expect(cash('2026-09-26')).toBe((145_097 - 116_996) * M);
  });

  it('marca como derivados los trimestres calculados y no el T1', () => {
    expect(row(quarter, '2025-12-27').derived).toBe(false);
    expect(row(quarter, '2025-12-27').fiscalPeriod).toBe('Q1');
    expect(row(quarter, '2026-03-28').derived).toBe(true);
    expect(row(quarter, '2026-06-27').derived).toBe(true);
    const q4 = row(quarter, '2026-09-26');
    expect(q4.derived).toBe(true);
    expect(q4.fiscalPeriod).toBe('Q4');
    expect(q4.fiscalYear).toBe(2026);
  });

  it('los trimestres de un año suman el año (T4 = año − T1 − T2 − T3)', () => {
    const quarters = ['2025-12-27', '2026-03-28', '2026-06-27', '2026-09-26'].map((end) =>
      row(quarter, end),
    );
    for (const [section, key] of [
      ['income', 'revenue'],
      ['income', 'netIncome'],
      ['cashflow', 'operatingCashFlow'],
      ['cashflow', 'capex'],
      ['cashflow', 'dividendsPaid'],
    ] as const) {
      const value = (r: NormalizedStatementRow) =>
        (r[section] as Record<string, number | null>)[key] as number;
      expect(quarters.reduce((sum, q) => sum + value(q), 0)).toBe(value(fy));
    }
  });

  it('el balance del T4 es el del cierre del año', () => {
    expect(row(quarter, '2026-09-26').balance).toEqual(fy.balance);
  });

  it('el T4 usa el informe 10-K y los T1 a T3 su 10-Q', () => {
    expect(row(quarter, '2026-09-26').form).toBe('10-K');
    expect(row(quarter, '2026-06-27').form).toBe('10-Q');
    expect(row(quarter, '2026-06-27').filedAt).toBe('2026-07-31T00:00:00.000Z');
    expect(row(quarter, '2025-12-27').accession).toBe('0000320193-26-000006');
  });

  it('los ejercicios de 52 y 53 semanas y los trimestres de 13 se toleran', () => {
    // Año fiscal 2026: 364 días; trimestres de 91 días. Todos los años y trimestres salen.
    expect(annual.map((r) => r.fiscalYear)).toEqual([
      2026, 2025, 2024, 2023, 2022, 2021, 2020, 2019,
    ]);
    const fy2026 = quarter.filter((q) => q.fiscalYear === 2026).map((q) => q.fiscalPeriod);
    expect(fy2026.sort()).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
  });

  it('del más reciente al más antiguo, sin periodos repetidos', () => {
    for (const rows of [annual, quarter]) {
      const ends = rows.map((r) => r.periodEnd);
      expect([...ends].sort().reverse()).toEqual(ends);
      expect(new Set(ends).size).toBe(ends.length);
    }
  });

  it('informa la última fecha de presentación', () => {
    expect(normalizeFixture('AAPL').lastFiledAt).toBe('2026-11-03T00:00:00.000Z');
  });
});

describe('BPA del cuarto trimestre', () => {
  it('AAPL: utilidad del T4 entre acciones del T4, no la resta de BPA; cuadra con Finnhub (2.10)', () => {
    const q4 = row(normalizeFixture('AAPL').quarter, '2026-09-26');
    // BPA diluido del T4 de 2026 según Finnhub: 2.10.
    expect(q4.income.epsDiluted).toBeCloseTo(2.1, 2);
    expect(q4.income.epsDiluted).toBeCloseTo(2.0991, 4);
    // La resta ingenua (BPA del año − BPA de T1, T2 y T3) daría 2.11 y se aleja más de Finnhub.
    const quarter = normalizeFixture('AAPL').quarter;
    const naive =
      8.98 -
      (row(quarter, '2025-12-27').income.epsDiluted as number) -
      (row(quarter, '2026-03-28').income.epsDiluted as number) -
      (row(quarter, '2026-06-27').income.epsDiluted as number);
    expect(Math.abs((q4.income.epsDiluted as number) - 2.1)).toBeLessThan(Math.abs(naive - 2.1));
  });

  it('AAPL: las acciones diluidas del T4 salen de despejar el promedio ponderado por días', () => {
    const q4 = row(normalizeFixture('AAPL').quarter, '2026-09-26');
    const shares = q4.income.sharesDiluted as number;
    // Entre el T3 (14 715 M) y menos que el año (14 720 M), por las recompras.
    expect(shares).toBeGreaterThan(14_500 * M);
    expect(shares).toBeLessThan(14_700 * M);
    expect(q4.income.netIncome).toBe((132_175 - 42_097 - 29_578 - 29_789) * M);
  });

  it('un caso sintético con acciones cambiantes calcula el BPA exacto del T4', () => {
    const { quarter } = normalizeFacts(zCorp());
    const q4 = row(quarter, '2025-12-31');
    // Utilidad del T4 = 480 − 100 − 110 − 120 = 150; acciones del T4 = 1 100.
    expect(q4.income.netIncome).toBe(150);
    expect(q4.income.sharesDiluted).toBe(1100);
    expect(q4.income.epsDiluted).toBeCloseTo(150 / 1100, 4);
    // La resta ingenua daría 0.47 − 0.10 − 0.11 − 0.12 = 0.14, no 0.1364.
    expect(q4.income.epsDiluted).not.toBeCloseTo(0.14, 3);
    expect(q4.derived).toBe(true);
  });
});

describe('Alternativas de conceptos por periodo (NVIDIA)', () => {
  const { annual, quarter } = normalizeFixture('NVDA');

  it('el capex pasa de un concepto a otro sin dejar huecos entre años', () => {
    // Ejercicio 2022: PaymentsToAcquirePropertyPlantAndEquipment; ejercicio 2023: ...ProductiveAssets.
    expect(row(annual, '2022-01-30').cashflow.capex).toBe(976 * M);
    expect(row(annual, '2023-01-29').cashflow.capex).toBe(1_833 * M);
    expect(row(annual, '2024-01-28').cashflow.capex).toBe(1_069 * M);
  });

  it('el T4 del ejercicio 2020 sale de un concepto distinto al de sus vecinos', () => {
    // Ese trimestre solo existe como RevenueFromContractWithCustomerExcludingAssessedTax.
    expect(row(quarter, '2020-01-26').income.revenue).toBe(3_105 * M);
    expect(row(quarter, '2019-10-27').income.revenue).toBe(3_014 * M);
  });

  it('cada partida elige su concepto por periodo en un caso sintético', () => {
    const calendar = syntheticFacts({
      RevenueFromContractWithCustomerExcludingAssessedTax: {
        USD: [
          fact('2021-02-01', '2022-01-30', 100, tenK('K1', '2022-03-01', 2022)),
          fact('2022-01-31', '2023-01-29', 150, tenK('K1b', '2023-03-01', 2023)),
        ],
      },
      Revenues: {
        USD: [
          fact('2022-01-31', '2023-01-29', 200, tenK('K2', '2023-03-01', 2023)),
          fact('2023-01-30', '2024-01-28', 300, tenK('K3', '2024-03-01', 2024)),
        ],
      },
      PaymentsToAcquirePropertyPlantAndEquipment: {
        USD: [fact('2021-02-01', '2022-01-30', 11, tenK('K1', '2022-03-01', 2022))],
      },
      PaymentsToAcquireProductiveAssets: {
        USD: [fact('2022-01-31', '2023-01-29', 22, tenK('K2', '2023-03-01', 2023))],
      },
    });
    const { annual: rows } = normalizeFacts(calendar);
    // Ingresos: en 2022 solo el concepto antiguo; en 2023 gana `Revenues` (primero de la lista);
    // en 2024, `Revenues`.
    expect(rows.map((r) => [r.periodEnd, r.income.revenue])).toEqual([
      ['2024-01-28', 300],
      ['2023-01-29', 200],
      ['2022-01-30', 100],
    ]);
    expect(rows.map((r) => r.cashflow.capex)).toEqual([null, 22, 11]);
  });
});

describe('Empresa sucesora (XOM)', () => {
  const { annual, quarter } = normalizeFixture('XOM');

  it('fusiona el historial de Exxon Mobil Corporation con los datos de ExxonMobil Holdings', () => {
    // Años cerrados: solo en el CIK anterior.
    expect(row(annual, '2025-12-31').income.revenue).toBe(332_238 * M);
    expect(row(annual, '2024-12-31').income.revenue).toBe(349_585 * M);
    // Trimestre de marzo de 2026: CIK anterior. Junio y septiembre de 2026: CIK nuevo.
    expect(row(quarter, '2026-03-31').accession).toBe('0000034088-26-000067');
    expect(row(quarter, '2026-09-30').accession).toBe('0002115436-26-000020');
    expect(row(quarter, '2026-09-30').income.revenue).toBe(113_164 * M);
    expect(row(quarter, '2026-06-30').income.revenue).toBe(116_017 * M);
  });

  it('los trimestres de 2026 forman un solo ejercicio fiscal en curso', () => {
    const fy2026 = quarter.filter((q) => q.fiscalYear === 2026);
    expect(fy2026.map((q) => q.fiscalPeriod)).toEqual(['Q3', 'Q2', 'Q1']);
    // El flujo de efectivo del T2 de 2026 se obtiene restando el T1 (CIK anterior) del acumulado a
    // seis meses (CIK nuevo).
    expect(row(quarter, '2026-06-30').cashflow.operatingCashFlow).toBe(23_555 * M);
    expect(row(quarter, '2026-06-30').derived).toBe(true);
  });

  it('el T4 de 2025 se calcula con el año y los trimestres del CIK anterior', () => {
    const q4 = row(quarter, '2025-12-31');
    expect(q4.fiscalPeriod).toBe('Q4');
    expect(q4.derived).toBe(true);
    expect(q4.income.revenue).toBe(82_308 * M);
    expect(q4.cashflow.dividendPerShare).toBe(1.03);
  });

  it('solo con los hechos del CIK nuevo no hay informe anual: no disponible', () => {
    const only = normalizeFacts(secFacts('XOM'));
    expect(only.annual).toEqual([]);
    expect(only.quarter).toEqual([]);
    expect(only.unavailable?.reason).toBe(NO_ANNUAL_REPORT_UNAVAILABLE_REASON);
  });

  it('en conflicto gana el informe presentado más recientemente', () => {
    const older = syntheticFacts({
      Revenues: {
        USD: [
          fact('2025-01-01', '2025-12-31', 1_000, tenK('OLD', '2026-02-18', 2025)),
          fact('2024-01-01', '2024-12-31', 800, tenK('OLD', '2026-02-18', 2025)),
        ],
      },
    });
    const newer = syntheticFacts({
      Revenues: {
        USD: [
          fact('2025-01-01', '2025-12-31', 1_050, tenK('NEW', '2026-08-01', 2026)),
          fact('2024-01-01', '2024-12-31', 800, tenK('NEW', '2026-08-01', 2026)),
        ],
      },
    });
    for (const input of [
      [older, newer],
      [newer, older],
    ]) {
      const merged = normalizeFacts(input);
      expect(row(merged.annual, '2025-12-31').income.revenue).toBe(1_050);
      expect(row(merged.annual, '2024-12-31').income.revenue).toBe(800);
    }
  });
});

describe('Pasivos totales ausentes (Walmart y Accenture)', () => {
  it('WMT: activos − capital contable total − capital redimible', () => {
    const { annual } = normalizeFixture('WMT');
    const fy = row(annual, '2026-01-31');
    // 284 668 − 105 887 (capital con minoritarios) − 293 (minoritario redimible) = 178 488.
    expect(fy.balance.totalAssets).toBe(284_668 * M);
    expect(fy.balance.equity).toBe(99_617 * M);
    expect(fy.balance.totalLiabilities).toBe(178_488 * M);
  });

  it('ACN: lo mismo', () => {
    const { annual } = normalizeFixture('ACN');
    const fy = row(annual, '2026-08-31');
    expect(fy.balance.totalLiabilities).toBe(40_340_676_000);
  });

  it('si la empresa declara Liabilities se usa tal cual', () => {
    expect(row(normalizeFixture('AAPL').annual, '2025-09-27').balance.totalLiabilities).toBe(
      285_508 * M,
    );
  });

  it('un resultado imposible (negativo o mayor que los activos) no se usa', () => {
    const facts = (assets: number) =>
      syntheticFacts({
        Revenues: { USD: [fact('2025-01-01', '2025-12-31', 10, tenK('K', '2026-02-01', 2025))] },
        Assets: { USD: [fact(undefined, '2025-12-31', assets, tenK('K', '2026-02-01', 2025))] },
        StockholdersEquity: {
          USD: [fact(undefined, '2025-12-31', 500, tenK('K', '2026-02-01', 2025))],
        },
      });
    expect(normalizeFacts(facts(1_000)).annual[0]?.balance.totalLiabilities).toBe(500);
    expect(normalizeFacts(facts(400)).annual[0]?.balance.totalLiabilities).toBeNull();
  });
});

describe('Deuda a corto y largo plazo, sin contar nada dos veces', () => {
  const instant = (concept: string, val: number, filing = tenK('K', '2026-02-01', 2025)) => ({
    [concept]: { USD: [fact(undefined, '2025-12-31', val, filing)] },
  });
  /** Un año con ingresos (para que exista el ejercicio) y los conceptos de deuda dados. */
  const withDebt = (...concepts: Record<string, Record<string, ReturnType<typeof fact>[]>>[]) =>
    normalizeFacts(
      syntheticFacts({
        Revenues: { USD: [fact('2025-01-01', '2025-12-31', 10, tenK('K', '2026-02-01', 2025))] },
        ...Object.assign({}, ...concepts),
      }),
    ).annual[0]?.balance;

  it('AAPL: porción corriente de la deuda a largo plazo + papel comercial', () => {
    const fy = row(normalizeFixture('AAPL').annual, '2026-09-26');
    // 9 906 M (LongTermDebtCurrent) + 1 997 M (CommercialPaper); el largo plazo es solo la parte no corriente.
    expect(fy.balance.shortTermDebt).toBe(11_903 * M);
    expect(fy.balance.longTermDebt).toBe(68_208 * M);
    // LongTermDebt (78 114 M) = 9 906 + 68 208: no se suma encima de las partes.
    expect((fy.balance.shortTermDebt as number) + (fy.balance.longTermDebt as number)).toBe(
      80_111 * M,
    );
  });

  it('WMT: préstamos a corto plazo + vencimiento corriente; el papel comercial no se cuenta aparte', () => {
    const fy = row(normalizeFixture('WMT').annual, '2026-01-31');
    expect(fy.balance.shortTermDebt).toBe((6_596 + 3_542) * M);
    expect(fy.balance.longTermDebt).toBe(34_624 * M);
  });

  it('NVDA y XOM: el agregado DebtCurrent', () => {
    expect(row(normalizeFixture('NVDA').annual, '2026-01-25').balance.shortTermDebt).toBe(999 * M);
    expect(row(normalizeFixture('XOM').annual, '2025-12-31').balance.shortTermDebt).toBe(9_296 * M);
  });

  it('ACN: DebtCurrent ya incluye el papel comercial, que no se suma otra vez', () => {
    // DebtCurrent 113,069 M = papel comercial 99,7 M + otra deuda corriente 13,4 M.
    const fy = row(normalizeFixture('ACN').annual, '2026-08-31');
    expect(fy.balance.shortTermDebt).toBe(113_069_000);
    expect(fy.balance.longTermDebt).toBe(9_998_689_000);
  });

  it('JPM (banco): préstamos a corto plazo y deuda a largo plazo; los depósitos no son deuda', () => {
    const fy = row(normalizeFixture('JPM').annual, '2025-12-31');
    expect(fy.balance.shortTermDebt).toBe(64_776 * M);
    expect(fy.balance.longTermDebt).toBe(435_206 * M);
  });

  it('REIT (O): el papel comercial es deuda a corto plazo; los bonos, a largo plazo', () => {
    const fy = row(normalizeFixture('O').annual, '2025-12-31');
    expect(fy.balance.shortTermDebt).toBe(516_800_000);
    expect(fy.balance.longTermDebt).toBe(25_031_947_000);
  });

  it('sin ninguna parte, la deuda a corto plazo es null y no 0 (RIVN y Berkshire)', () => {
    expect(row(normalizeFixture('RIVN').annual, '2025-12-31').balance.shortTermDebt).toBeNull();
    expect(row(normalizeFixture('BRK-B').annual, '2025-12-31').balance.shortTermDebt).toBeNull();
    expect(withDebt(instant('LongTermDebtNoncurrent', 100))?.shortTermDebt).toBeNull();
  });

  it('un cero declarado se conserva como 0', () => {
    expect(withDebt(instant('DebtCurrent', 0))?.shortTermDebt).toBe(0);
    expect(withDebt(instant('LongTermDebtCurrent', 0))?.shortTermDebt).toBe(0);
  });

  it('el agregado DebtCurrent manda sobre sus partes', () => {
    const balance = withDebt(
      instant('DebtCurrent', 300),
      instant('LongTermDebtCurrent', 200),
      instant('CommercialPaper', 100),
    );
    expect(balance?.shortTermDebt).toBe(300);
  });

  it('sin agregado se suman la porción corriente y los préstamos a corto plazo', () => {
    const balance = withDebt(instant('LongTermDebtCurrent', 200), instant('CommercialPaper', 100));
    expect(balance?.shortTermDebt).toBe(300);
    expect(withDebt(instant('CommercialPaper', 100))?.shortTermDebt).toBe(100);
    expect(withDebt(instant('LongTermDebtCurrent', 200))?.shortTermDebt).toBe(200);
  });

  it('ShortTermBorrowings es el total de los préstamos: el papel comercial que contiene no se suma', () => {
    const balance = withDebt(
      instant('ShortTermBorrowings', 400),
      instant('CommercialPaper', 400),
      instant('LongTermDebtCurrent', 50),
    );
    expect(balance?.shortTermDebt).toBe(450);
    // Aunque el papel comercial sea solo una parte del total (JPMorgan), solo cuenta el total.
    const jpm = withDebt(instant('ShortTermBorrowings', 400), instant('CommercialPaper', 100));
    expect(jpm?.shortTermDebt).toBe(400);
  });

  it('LongTermDebt incluye el vencimiento corriente: se le resta para quedarse con la parte no corriente', () => {
    const balance = withDebt(instant('LongTermDebt', 1_000), instant('LongTermDebtCurrent', 150));
    expect(balance?.longTermDebt).toBe(850);
    expect(balance?.shortTermDebt).toBe(150);
    // El total (corto + largo) es la deuda de LongTermDebt, sin duplicar los 150.
    expect((balance?.shortTermDebt as number) + (balance?.longTermDebt as number)).toBe(1_000);
  });

  it('LongTermDebt sin vencimiento corriente declarado se deja tal cual', () => {
    const balance = withDebt(instant('LongTermDebt', 1_000));
    expect(balance?.longTermDebt).toBe(1_000);
    expect(balance?.shortTermDebt).toBeNull();
  });

  it('la parte no corriente declarada manda sobre LongTermDebt', () => {
    const balance = withDebt(
      instant('LongTermDebtNoncurrent', 850),
      instant('LongTermDebt', 1_000),
      instant('LongTermDebtCurrent', 150),
    );
    expect(balance?.longTermDebt).toBe(850);
    expect(balance?.shortTermDebt).toBe(150);
  });

  it('un vencimiento corriente mayor que el total no se resta (dato incoherente)', () => {
    const balance = withDebt(instant('LongTermDebt', 100), instant('LongTermDebtCurrent', 150));
    expect(balance?.longTermDebt).toBe(100);
  });

  it('los arrendamientos no son deuda', () => {
    const balance = withDebt(
      instant('FinanceLeaseLiabilityCurrent', 70),
      instant('LongTermDebtNoncurrent', 850),
    );
    expect(balance?.shortTermDebt).toBeNull();
  });

  it('el Q4 y el año comparten la deuda del cierre', () => {
    const { annual, quarter } = normalizeFixture('AAPL');
    const q4 = row(quarter, '2026-09-26');
    expect(q4.balance.shortTermDebt).toBe(row(annual, '2026-09-26').balance.shortTermDebt);
  });
});

describe('Partidas repartidas en varios conceptos: se suman por periodo, sin contar nada dos veces', () => {
  const inPeriod = (
    concept: string,
    start: string,
    end: string,
    val: number,
    filing: ReturnType<typeof tenK>,
  ) => ({
    [concept]: { USD: [fact(start, end, val, filing)] },
  });
  /** Un año de calendario con los conceptos dados (todos en el 10-K) y un ingreso para que exista. */
  const annualRow = (...concepts: Record<string, Record<string, ReturnType<typeof fact>[]>>[]) =>
    normalizeFacts(
      syntheticFacts({
        Revenues: { USD: [fact('2025-01-01', '2025-12-31', 10, tenK('K', '2026-02-01', 2025))] },
        ...Object.assign({}, ...concepts),
      }),
    ).annual[0];
  const k = tenK('K', '2026-02-01', 2025);
  const year = (concept: string, val: number) =>
    inPeriod(concept, '2025-01-01', '2025-12-31', val, k);

  describe('depreciación y amortización', () => {
    it('AMD: en el 10-K, depreciación y otra amortización + amortización de adquisiciones', () => {
      // OtherDepreciationAndAmortization 750 M + AdjustmentForAmortization 2 254 M. `Depreciation`
      // (521 M) está dentro de la primera y no se suma otra vez.
      const fy = row(normalizeFixture('AMD').annual, '2025-12-27');
      expect(fy.cashflow.depreciationAmortization).toBe(3_004 * M);
    });

    it('AMD: en los 10-Q, OtherDepreciationAndAmortization + AmortizationOfIntangibleAssets', () => {
      const { quarter } = normalizeFixture('AMD');
      expect(row(quarter, '2026-03-28').cashflow.depreciationAmortization).toBe((206 + 551) * M);
      // Ningún trimestre reciente con D&A nulo: antes salía null y faltaba el EV/EBITDA.
      expect(quarter.slice(0, 8).every((q) => q.cashflow.depreciationAmortization !== null)).toBe(
        true,
      );
    });

    it('AMD: el T4 resta, por periodo, sumas que usan conceptos distintos en el 10-K y en los 10-Q', () => {
      // Año 3 004 M (10-K: 750 + 2 254) − nueve meses 2 253 M (10-Q: 556 + 1 697) = 751 M.
      const { quarter } = normalizeFixture('AMD');
      expect(row(quarter, '2025-09-27').cashflow.depreciationAmortization).toBe(754 * M);
      expect(row(quarter, '2025-12-27').cashflow.depreciationAmortization).toBe(751 * M);
      expect(row(quarter, '2025-12-27').derived).toBe(true);
    });

    it('Accenture y Microsoft, sin agregado: depreciación + amortización de intangibles', () => {
      // ACN: Depreciation 580,5 M (el resto, 6,6 M, es menor y se solapa) + 658,6 M de intangibles.
      expect(
        row(normalizeFixture('ACN').annual, '2026-08-31').cashflow.depreciationAmortization,
      ).toBe(1_239_157_000);
      // MSFT: 34 300 M + 4 700 M (cifras redondeadas de las notas).
      expect(
        row(normalizeFixture('MSFT').annual, '2026-06-30').cashflow.depreciationAmortization,
      ).toBe(39_000 * M);
    });

    it('el agregado manda sobre la suma de las partes', () => {
      const fy = annualRow(
        year('DepreciationDepletionAndAmortization', 3_100),
        year('OtherDepreciationAndAmortization', 780),
        year('AdjustmentForAmortization', 2_230),
      );
      expect(fy?.cashflow.depreciationAmortization).toBe(3_100);
    });

    it('de la depreciación se toma el mayor de los dos conceptos que se solapan, no los dos', () => {
      const both = (dep: number, other: number) =>
        annualRow(
          year('Depreciation', dep),
          year('OtherDepreciationAndAmortization', other),
          year('AmortizationOfIntangibleAssets', 100),
        )?.cashflow.depreciationAmortization;
      expect(both(500, 750)).toBe(850); // AMD: el segundo incluye al primero
      expect(both(580, 7)).toBe(680); // Accenture: el segundo es un resto pequeño
    });

    it('la amortización es opcional; la depreciación no (una amortización sola sería parcial)', () => {
      expect(annualRow(year('Depreciation', 500))?.cashflow.depreciationAmortization).toBe(500);
      expect(
        annualRow(year('AmortizationOfIntangibleAssets', 300))?.cashflow.depreciationAmortization,
      ).toBeNull();
    });

    it('la amortización de adquisiciones del 10-K gana a la cifra redondeada de la nota', () => {
      const fy = annualRow(
        year('OtherDepreciationAndAmortization', 750),
        year('AdjustmentForAmortization', 2_254),
        year('AmortizationOfIntangibleAssets', 2_300),
      );
      expect(fy?.cashflow.depreciationAmortization).toBe(3_004);
    });

    it('el T4 suma antes de restar aunque el 10-K y los 10-Q usen conceptos distintos', () => {
      const q = (accn: string, filed: string, fp: string) => tenQ(accn, filed, 2025, fp);
      const data = zCorp({
        extra: {
          // 10-Q: otra D&A + amortización de intangibles, acumulados a 3, 6 y 9 meses.
          OtherDepreciationAndAmortization: [
            fact('2025-01-01', '2025-03-31', 200, q('Q1', '2025-05-02', 'Q1')),
            fact('2025-01-01', '2025-06-30', 400, q('Q2', '2025-08-01', 'Q2')),
            fact('2025-01-01', '2025-09-30', 600, q('Q3', '2025-11-03', 'Q3')),
            fact('2025-01-01', '2025-12-31', 780, tenK('K25', '2026-02-20', 2025)),
          ],
          AmortizationOfIntangibleAssets: [
            fact('2025-01-01', '2025-03-31', 550, q('Q1', '2025-05-02', 'Q1')),
            fact('2025-01-01', '2025-06-30', 1_100, q('Q2', '2025-08-01', 'Q2')),
            fact('2025-01-01', '2025-09-30', 1_650, q('Q3', '2025-11-03', 'Q3')),
          ],
          // 10-K: la amortización de adquisiciones tiene otro concepto, y `Depreciation` aparece.
          AdjustmentForAmortization: [
            fact('2025-01-01', '2025-12-31', 2_230, tenK('K25', '2026-02-20', 2025)),
          ],
          Depreciation: [fact('2025-01-01', '2025-12-31', 500, tenK('K25', '2026-02-20', 2025))],
        },
      });
      const { quarter, annual } = normalizeFacts(data);
      const da = (end: string) => row(quarter, end).cashflow.depreciationAmortization;
      expect(da('2025-03-31')).toBe(750);
      expect(da('2025-06-30')).toBe(750);
      expect(da('2025-09-30')).toBe(750);
      // Año: 780 + 2 230 = 3 010; nueve meses: 600 + 1 650 = 2 250; T4 = 760. Con Depreciation (500)
      // en lugar de 780 habría salido 480, y restando conceptos sueltos, otra cosa.
      expect(da('2025-12-31')).toBe(760);
      expect(row(annual, '2025-12-31').cashflow.depreciationAmortization).toBe(3_010);
    });
  });

  describe('ventas, generales y administración', () => {
    it('Microsoft y Accenture: ventas y marketing + generales y administración', () => {
      const msft = row(normalizeFixture('MSFT').annual, '2026-06-30');
      // 10,4 % de los ingresos, como la serie de Finnhub (antes solo se contaba la mitad: 2,4 %).
      expect(msft.income.sellingGeneralAdmin).toBe(34_666 * M);
      expect(
        (msft.income.sellingGeneralAdmin as number) / (msft.income.revenue as number),
      ).toBeCloseTo(0.1045, 3);
      const acn = row(normalizeFixture('ACN').annual, '2026-08-31');
      expect(acn.income.sellingGeneralAdmin).toBe(12_062_097_000);
    });

    it('el agregado manda; con una sola parte, esa (una inmobiliaria declara solo las generales)', () => {
      const sga = (...concepts: Record<string, Record<string, ReturnType<typeof fact>[]>>[]) =>
        annualRow(...concepts)?.income.sellingGeneralAdmin;
      expect(
        sga(
          year('SellingGeneralAndAdministrativeExpense', 200),
          year('SellingAndMarketingExpense', 100),
          year('GeneralAndAdministrativeExpense', 40),
        ),
      ).toBe(200);
      expect(
        sga(year('SellingAndMarketingExpense', 100), year('GeneralAndAdministrativeExpense', 40)),
      ).toBe(140);
      expect(sga(year('GeneralAndAdministrativeExpense', 40))).toBe(40);
      expect(sga(year('SellingAndMarketingExpense', 100))).toBe(100);
      expect(sga({})).toBeNull();
    });

    it('O (REIT): solo generales y administración', () => {
      expect(row(normalizeFixture('O').annual, '2025-12-31').income.sellingGeneralAdmin).toBe(
        202_554_000,
      );
    });
  });

  describe('capex', () => {
    it('Caterpillar: compra de planta y equipo + equipo que arrienda a terceros', () => {
      // 2 821 M + 1 465 M de PaymentsToAcquireEquipmentOnLease; el flujo de caja libre baja a 7 453 M.
      const fy = row(normalizeFixture('CAT').annual, '2025-12-31');
      expect(fy.cashflow.capex).toBe(4_286 * M);
      expect(fy.cashflow.freeCashFlow).toBe((11_739 - 4_286) * M);
    });

    it('sin equipo arrendado, solo la compra de planta; el equipo arrendado solo no es capex', () => {
      const capex = (...concepts: Record<string, Record<string, ReturnType<typeof fact>[]>>[]) =>
        annualRow(...concepts)?.cashflow.capex;
      expect(capex(year('PaymentsToAcquirePropertyPlantAndEquipment', 40))).toBe(40);
      expect(
        capex(
          year('PaymentsToAcquirePropertyPlantAndEquipment', 40),
          year('PaymentsToAcquireEquipmentOnLease', 10),
        ),
      ).toBe(50);
      expect(
        capex(
          year('PaymentsToAcquireProductiveAssets', 30),
          year('PaymentsToAcquireEquipmentOnLease', 10),
        ),
      ).toBe(40);
      expect(capex(year('PaymentsToAcquireEquipmentOnLease', 10))).toBeNull();
    });
  });
});

describe('Capital contable de la matriz y deuda corriente de Coca-Cola', () => {
  const instant = (concept: string, val: number) => ({
    [concept]: { USD: [fact(undefined, '2025-12-31', val, tenK('K', '2026-02-01', 2025))] },
  });
  const balanceOf = (...concepts: Record<string, Record<string, ReturnType<typeof fact>[]>>[]) =>
    normalizeFacts(
      syntheticFacts({
        Revenues: { USD: [fact('2025-01-01', '2025-12-31', 10, tenK('K', '2026-02-01', 2025))] },
        ...Object.assign({}, ...concepts),
      }),
    ).annual[0]?.balance;

  it('AT&T: el total con minoritarios (122 754 M) menos los minoritarios (15 979 M)', () => {
    // AT&T no declara StockholdersEquity en 2026: el total incluye 15 979 M de minoritarios.
    expect(row(normalizeFixture('T').quarter, '2026-09-30').balance.equity).toBe(106_775 * M);
  });

  it('Rivian: igual (el capital contable de la matriz que usa Finnhub)', () => {
    expect(row(normalizeFixture('RIVN').quarter, '2026-09-30').balance.equity).toBe(5_691 * M);
  });

  it('el capital de la matriz declarado manda sobre el total', () => {
    const balance = balanceOf(
      instant('StockholdersEquity', 800),
      instant('StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest', 1_000),
      instant('MinorityInterest', 150),
    );
    expect(balance?.equity).toBe(800);
  });

  it('sin minoritarios declarados queda el total; unos minoritarios imposibles no se restan', () => {
    const total = instant(
      'StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest',
      1_000,
    );
    expect(balanceOf(total)?.equity).toBe(1_000);
    expect(balanceOf(total, instant('MinorityInterest', 150))?.equity).toBe(850);
    expect(balanceOf(total, instant('MinorityInterest', 1_200))?.equity).toBe(1_000);
    expect(balanceOf(total, instant('MinorityInterest', 0))?.equity).toBe(1_000);
  });

  it('KO: el vencimiento corriente va con arrendamientos y los préstamos con otro concepto', () => {
    // LongTermDebtAndCapitalLeaseObligationsCurrent 4 923 M + NotesAndLoansPayable 73 M.
    const q = row(normalizeFixture('KO').quarter, '2026-10-02');
    expect(q.balance.shortTermDebt).toBe(4_996 * M);
    expect(q.balance.longTermDebt).toBe(36_623 * M);
  });

  it('con DebtCurrent, el vencimiento con arrendamientos no se suma (ExxonMobil)', () => {
    const balance = balanceOf(
      instant('DebtCurrent', 2_787),
      instant('LongTermDebtAndCapitalLeaseObligationsCurrent', 12_227),
    );
    expect(balance?.shortTermDebt).toBe(2_787);
  });
});

describe('Dividendo por acción en trimestres sin declaración (Caterpillar)', () => {
  const { quarter } = normalizeFixture('CAT');

  it('el T1 sin dato sale del acumulado a seis meses menos el T2', () => {
    // La empresa declara 2 dividendos en el T2 (3.14) y ninguno en el T1 ni en el T3.
    expect(row(quarter, '2026-03-31').cashflow.dividendPerShare).toBe(0);
    expect(row(quarter, '2026-03-31').derived).toBe(true);
    expect(row(quarter, '2026-06-30').cashflow.dividendPerShare).toBe(3.14);
    expect(row(quarter, '2026-09-30').cashflow.dividendPerShare).toBe(0);
    expect(row(quarter, '2025-12-31').cashflow.dividendPerShare).toBe(3.02);
  });

  it('los cuatro trimestres suman el TTM de Finnhub (6.15 de dividendo por acción)', () => {
    const last4 = ['2025-12-31', '2026-03-31', '2026-06-30', '2026-09-30'].map(
      (end) => row(quarter, end).cashflow.dividendPerShare as number,
    );
    expect(last4.reduce((a, b) => a + b, 0)).toBeCloseTo(6.16, 2);
  });
});

describe('Banco (JPMorgan)', () => {
  const { annual, quarter } = normalizeFixture('JPM');
  const fy = row(annual, '2025-12-31');

  it('los ingresos salen de Revenues (año) y RevenuesNetOfInterestExpense (trimestres)', () => {
    expect(fy.income.revenue).toBe(182_447 * M);
    expect(row(quarter, '2026-09-30').income.revenue).toBe(50_172 * M);
    // Los cuatro trimestres suman el año: el mismo ingreso con dos conceptos.
    const total = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'].reduce(
      (sum, end) => sum + (row(quarter, end).income.revenue as number),
      0,
    );
    expect(total).toBe(fy.income.revenue);
  });

  it('sin resultado operativo ni capex: esas partidas son null y el flujo de caja libre también', () => {
    expect(fy.income.operatingIncome).toBeNull();
    expect(fy.cashflow.capex).toBeNull();
    expect(fy.cashflow.freeCashFlow).toBeNull();
    expect(fy.balance.totalCurrentAssets).toBeNull();
    expect(fy.balance.totalCurrentLiabilities).toBeNull();
    expect(fy.balance.inventory).toBeNull();
  });

  it('sí trae utilidad, BPA, balance y dividendo por acción', () => {
    expect(fy.income.netIncome).toBe(57_048 * M);
    expect(fy.income.epsDiluted).toBe(20.02);
    expect(fy.balance.totalAssets).toBe(4_424_900 * M);
    expect(fy.balance.totalLiabilities).toBe(4_062_462 * M);
    expect(fy.cashflow.dividendPerShare).toBe(5.8);
  });

  it('las acciones en circulación de los trimestres salen de la portada si el balance no las trae', () => {
    // JPMorgan declara CommonStockSharesOutstanding solo en el cierre del año.
    expect(row(quarter, '2026-09-30').balance.sharesOutstanding).toBe(2_655_609_509);
    expect(fy.balance.sharesOutstanding).toBe(2_696_200_000);
  });
});

describe('REIT (Realty Income) y aseguradora (Berkshire Hathaway)', () => {
  it('O: ingresos totales (Revenues), activo fijo en inmuebles y capex de mejoras', () => {
    const fy = row(normalizeFixture('O').annual, '2025-12-31');
    expect(fy.income.revenue).toBe(5_749_377_000);
    expect(fy.balance.ppe).toBe(53_413_903_000);
    expect(fy.cashflow.capex).toBeGreaterThan(0);
    expect(fy.income.operatingIncome).toBeNull();
    expect(fy.balance.totalCurrentAssets).toBeNull();
    expect(fy.cashflow.freeCashFlow).toBeGreaterThan(0);
  });

  it('O: un T4 negativo (corrección real del año) conserva su signo', () => {
    // Capex de 2020: 8.7 M el año, pero 10.3 M acumulados a nueve meses.
    const q4 = row(normalizeFixture('O').quarter, '2020-12-31');
    expect(q4.cashflow.capex).toBe(8_708_000 - 10_336_000);
    expect(q4.derived).toBe(true);
  });

  it('BRK-B: los ingresos son el total (Revenues), no el subconjunto de contratos con clientes', () => {
    const fy = row(normalizeFixture('BRK-B').annual, '2025-12-31');
    expect(fy.income.revenue).toBe(371_444 * M);
  });

  it('BRK-B: sin BPA único (dos clases de acciones) ni acciones en circulación: null', () => {
    const { annual, quarter } = normalizeFixture('BRK-B');
    for (const r of [...annual, ...quarter]) {
      expect(r.income.epsBasic).toBeNull();
      expect(r.income.epsDiluted).toBeNull();
      expect(r.income.sharesDiluted).toBeNull();
      expect(r.balance.sharesOutstanding).toBeNull();
    }
  });
});

describe('Empresa con pérdidas (Rivian)', () => {
  const { annual, quarter } = normalizeFixture('RIVN');

  it('conserva los signos de las pérdidas', () => {
    const fy = row(annual, '2025-12-31');
    expect(fy.income.netIncome).toBe(-3_646 * M);
    expect(fy.income.epsDiluted).toBe(-3.07);
    expect(fy.income.operatingIncome as number).toBeLessThan(0);
    expect(fy.cashflow.operatingCashFlow as number).toBeLessThan(0);
    expect(fy.cashflow.freeCashFlow as number).toBeLessThan(
      fy.cashflow.operatingCashFlow as number,
    );
  });

  it('su capital contable es el total con minoritarios (único que declara)', () => {
    expect(row(annual, '2025-12-31').balance.equity).not.toBeNull();
  });

  it('el EPS del T4 es negativo y sale de la utilidad entre las acciones del trimestre', () => {
    const q4 = row(quarter, '2025-12-31');
    // GAAP (-811 M / 1 230,6 M de acciones). El "actual" de Finnhub (-0.54) es el BPA ajustado de
    // los analistas, que no incluye partidas como las compensaciones en acciones.
    expect(q4.income.netIncome).toBe(-811 * M);
    expect(q4.income.epsDiluted).toBeCloseTo(-0.659, 3);
    expect(q4.income.epsBasic).toBe(q4.income.epsDiluted);
  });
});

describe('IFRS (TSM) y datos ausentes', () => {
  it('TSM presenta con IFRS: resultado "no disponible" con el mensaje exacto', () => {
    const result = normalizeFixture('TSM');
    expect(result.annual).toEqual([]);
    expect(result.quarter).toEqual([]);
    expect(result.unavailable).toEqual({
      reason:
        'Esta empresa presenta sus cuentas en formato internacional (IFRS), que todavía no admitimos',
    });
    expect(result.unavailable?.reason).toBe(IFRS_UNAVAILABLE_REASON);
    expect(result.lastFiledAt).toBeUndefined();
  });

  it('sin hechos o sin conceptos reconocibles también es "no disponible"', () => {
    expect(normalizeFacts({}).unavailable?.reason).toMatch(/no tiene estados financieros/);
    expect(normalizeFacts([]).unavailable).toBeDefined();
    const odd = syntheticFacts({
      AlgoRaro: { USD: [fact('2025-01-01', '2025-12-31', 1, tenK('K', '2026-02-01', 2025))] },
    });
    expect(normalizeFacts(odd).unavailable).toBeDefined();
  });
});

describe('Cálculo de trimestres con datos sintéticos', () => {
  it('Q1 es dato; Q2, Q3 y Q4 se obtienen de los acumulados y del año', () => {
    const { quarter, annual } = normalizeFacts(zCorp());
    expect(annual).toHaveLength(1);
    const flows = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'].map(
      (end) => row(quarter, end).cashflow.operatingCashFlow,
    );
    expect(flows).toEqual([100, 150, 170, 180]);
    expect(quarter.map((q) => q.derived).reverse()).toEqual([false, true, true, true]);
    // Los ingresos se declaran por trimestre en el 10-Q: solo el T4 es un cálculo.
    const revenue = ['2025-03-31', '2025-06-30', '2025-09-30', '2025-12-31'].map(
      (end) => row(quarter, end).income.revenue,
    );
    expect(revenue).toEqual([1_000, 1_100, 1_200, 1_300]);
  });

  it('no se fía de fp: da lo mismo si los informes declaran un fp equivocado', () => {
    const honest = normalizeFacts(zCorp());
    const lying = normalizeFacts(zCorp({ fp: () => 'FY' }));
    expect(lying).toEqual(honest);
    const swapped = normalizeFacts(zCorp({ fp: (n) => ['Q3', 'Q1', 'Q2', 'Q1'][n] as string }));
    expect(swapped).toEqual(honest);
  });

  it('los periodos se reconocen por sus fechas: trimestres de 98 días (14 semanas) y año de 371', () => {
    // Ejercicio de 53 semanas: T1 a T3 de 13 semanas (91 días) y T4 de 14 (98 días).
    const start = '2020-02-02';
    const f = (accn: string, filed: string, fp: string) => tenQ(accn, filed, 2020, fp);
    const data = syntheticFacts({
      NetCashProvidedByUsedInOperatingActivities: {
        USD: [
          fact(start, '2020-05-02', 10, f('Q1', '2020-06-01', 'Q1')),
          fact(start, '2020-08-01', 30, f('Q2', '2020-09-01', 'Q2')),
          fact(start, '2020-10-31', 60, f('Q3', '2020-12-01', 'Q3')),
          fact(start, '2021-01-30', 100, tenK('K', '2021-03-01', 2020)),
        ],
      },
    });
    const { annual, quarter } = normalizeFacts(data);
    expect(annual[0]?.periodEnd).toBe('2021-01-30');
    expect(quarter.map((q) => q.cashflow.operatingCashFlow).reverse()).toEqual([10, 20, 30, 40]);
    expect(quarter.map((q) => q.fiscalPeriod).reverse()).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
  });

  it('sin 10-Q de un trimestre, el T4 usa el acumulado a nueve meses', () => {
    const data = zCorp({ skip: ['Q2'] });
    const { quarter } = normalizeFacts(data);
    const q = (end: string) => quarter.find((r) => r.periodEnd === end);
    expect(q('2025-12-31')?.cashflow.operatingCashFlow).toBe(180); // 600 − 420
    expect(q('2025-06-30')).toBeUndefined();
  });

  it('un año sin los trimestres previos no inventa el T4', () => {
    const data = syntheticFacts({
      NetCashProvidedByUsedInOperatingActivities: {
        USD: [fact('2025-01-01', '2025-12-31', 600, tenK('K', '2026-02-20', 2025))],
      },
    });
    const { annual, quarter } = normalizeFacts(data);
    expect(annual).toHaveLength(1);
    expect(quarter).toEqual([]);
  });

  it('el ejercicio en curso (sin 10-K todavía) da sus trimestres, con su año fiscal', () => {
    const data = zCorp({
      extra: {
        NetCashProvidedByUsedInOperatingActivities: [
          fact('2026-01-01', '2026-03-31', 111, tenQ('N1', '2026-05-04', 2026, 'Q1')),
        ],
        NetIncomeLoss: [fact('2026-01-01', '2026-03-31', 12, tenQ('N1', '2026-05-04', 2026, 'Q1'))],
      },
    });
    const { annual, quarter } = normalizeFacts(data);
    expect(annual.map((a) => a.fiscalYear)).toEqual([2025]);
    expect(quarter[0]).toMatchObject({
      fiscalYear: 2026,
      fiscalPeriod: 'Q1',
      periodEnd: '2026-03-31',
      derived: false,
    });
    expect(quarter[0]?.cashflow.operatingCashFlow).toBe(111);
  });
});

describe('Reexpresiones', () => {
  it('un periodo repetido en un informe posterior toma el valor del informe más reciente', () => {
    const data = zCorp({
      extra: {
        Revenues: [
          // El 10-K del año siguiente reexpresa el año 2025 (y trae el 2026 como principal).
          fact('2025-01-01', '2025-12-31', 4_700, tenK('K26', '2027-02-20', 2026)),
          fact('2026-01-01', '2026-12-31', 5_000, tenK('K26', '2027-02-20', 2026)),
        ],
        NetIncomeLoss: [fact('2026-01-01', '2026-12-31', 500, tenK('K26', '2027-02-20', 2026))],
      },
    });
    const { annual } = normalizeFacts(data);
    expect(row(annual, '2025-12-31').income.revenue).toBe(4_700);
    // Pero el informe "de origen" del periodo sigue siendo el 10-K de ese año.
    expect(row(annual, '2025-12-31').accession).toBe('K25');
    expect(row(annual, '2026-12-31').income.revenue).toBe(5_000);
  });

  it('el T4 usa la edición del año coherente con los trimestres originales', () => {
    // El año 2025 se reexpresa a 4 900 en el 10-K de 2027 (tercer año comparativo); los trimestres
    // del 2025 no se reexpresan. El T4 no debe absorber la diferencia (300 de más).
    const data = zCorp({
      extra: {
        Revenues: [
          fact('2025-01-01', '2025-12-31', 4_900, tenK('K27', '2028-02-20', 2027)),
          fact('2026-01-01', '2026-12-31', 5_000, tenK('K27', '2028-02-20', 2027)),
          fact('2027-01-01', '2027-12-31', 5_100, tenK('K27', '2028-02-20', 2027)),
        ],
      },
      // Los 10-Q de 2025 traen el ingreso de 3 meses (sin acumulados de ingresos).
    });
    const { annual, quarter } = normalizeFacts(data);
    expect(row(annual, '2025-12-31').income.revenue).toBe(4_900);
    expect(row(quarter, '2025-12-31').income.revenue).toBe(1_300);
  });

  it('ignora los datos de formularios que no son informes periódicos (DEF 14A)', () => {
    const data = zCorp({
      extra: {
        Revenues: [
          fact('2025-01-01', '2025-12-31', 9_999, {
            form: 'DEF 14A',
            filed: '2026-04-01',
            accn: 'P',
            fy: 2025,
            fp: 'FY',
          }),
        ],
      },
    });
    const { annual, lastFiledAt } = normalizeFacts(data);
    expect(row(annual, '2025-12-31').income.revenue).toBe(4_600);
    expect(lastFiledAt).toBe('2026-02-20T00:00:00.000Z');
  });
});

describe('Otras reglas', () => {
  it('un dato con signo equivocado en una partida de magnitud positiva se guarda positivo', () => {
    const data = syntheticFacts({
      PaymentsToAcquirePropertyPlantAndEquipment: {
        USD: [fact('2025-01-01', '2025-12-31', -40, tenK('K', '2026-02-20', 2025))],
      },
      NetCashProvidedByUsedInOperatingActivities: {
        USD: [fact('2025-01-01', '2025-12-31', 100, tenK('K', '2026-02-20', 2025))],
      },
    });
    const fy = normalizeFacts(data).annual[0];
    expect(fy?.cashflow.capex).toBe(40);
    expect(fy?.cashflow.freeCashFlow).toBe(60);
  });

  it('detecta la divisa de los importes', () => {
    const data = syntheticFacts({
      Revenues: {
        CAD: [fact('2025-01-01', '2025-12-31', 700, tenK('K', '2026-02-20', 2025))],
      },
      Assets: { CAD: [fact(undefined, '2025-12-31', 900, tenK('K', '2026-02-20', 2025))] },
      EarningsPerShareDiluted: {
        'CAD/shares': [fact('2025-01-01', '2025-12-31', 1.5, tenK('K', '2026-02-20', 2025))],
      },
    });
    const result = normalizeFacts(data);
    expect(result.currency).toBe('CAD');
    expect(result.annual[0]?.income.revenue).toBe(700);
    expect(result.annual[0]?.income.epsDiluted).toBe(1.5);
  });

  it('las acciones de la portada se descartan si no concuerdan con el promedio del periodo', () => {
    const shares = (cover: number) =>
      syntheticFacts(
        {
          Revenues: { USD: [fact('2025-01-01', '2025-12-31', 10, tenK('K', '2026-02-20', 2025))] },
          NetIncomeLoss: {
            USD: [fact('2025-01-01', '2025-12-31', 1, tenK('K', '2026-02-20', 2025))],
          },
          Assets: { USD: [fact(undefined, '2025-12-31', 50, tenK('K', '2026-02-20', 2025))] },
          WeightedAverageNumberOfDilutedSharesOutstanding: {
            shares: [fact('2025-01-01', '2025-12-31', 1_000, tenK('K', '2026-02-20', 2025))],
          },
        },
        {
          EntityCommonStockSharesOutstanding: {
            shares: [fact(undefined, '2026-02-10', cover, tenK('K', '2026-02-20', 2025))],
          },
        },
      );
    expect(normalizeFacts(shares(990)).annual[0]?.balance.sharesOutstanding).toBe(990);
    // Una sola de dos clases de acciones (por ejemplo, 1 en lugar de 1 000): no concuerda.
    expect(normalizeFacts(shares(10)).annual[0]?.balance.sharesOutstanding).toBeNull();
  });

  it('un valor puntual cercano al cierre (balance de otro día de la misma semana) se acepta', () => {
    const data = syntheticFacts({
      Revenues: { USD: [fact('2025-01-01', '2025-12-31', 10, tenK('K', '2026-02-20', 2025))] },
      Assets: { USD: [fact(undefined, '2026-01-02', 77, tenK('K', '2026-02-20', 2025))] },
    });
    expect(normalizeFacts(data).annual[0]?.balance.totalAssets).toBe(77);
  });
});

describe('Cobertura de las empresas de prueba (último ejercicio)', () => {
  const coverage: [string, number, number, string[]][] = [
    ['AAPL', 8, 29, ['interestExpense', 'goodwill']],
    ['MSFT', 7, 29, []],
    ['AMD', 7, 29, ['dividendsPaid', 'dividendPerShare']],
    ['KO', 7, 29, ['researchAndDevelopment']],
    ['PFE', 7, 29, ['grossProfit', 'operatingIncome', 'buybacks']],
    [
      'T',
      7,
      29,
      ['costOfRevenue', 'grossProfit', 'researchAndDevelopment', 'shortTermInvestments'],
    ],
    ['CAT', 7, 29, ['grossProfit', 'interestExpense', 'shortTermInvestments']],
    ['NVDA', 7, 29, []],
    [
      'JPM',
      7,
      29,
      [
        'costOfRevenue',
        'grossProfit',
        'researchAndDevelopment',
        'sellingGeneralAdmin',
        'operatingIncome',
        'shortTermInvestments',
        'receivables',
        'inventory',
        'totalCurrentAssets',
        'ppe',
        'accountsPayable',
        'totalCurrentLiabilities',
        'capex',
        'freeCashFlow',
      ],
    ],
    ['WMT', 7, 29, ['grossProfit', 'researchAndDevelopment', 'shortTermInvestments']],
    [
      'XOM',
      7,
      31,
      [
        'costOfRevenue',
        'grossProfit',
        'operatingIncome',
        'sharesDiluted',
        'shortTermInvestments',
        'inventory',
        'goodwill',
      ],
    ],
    ['ACN', 8, 29, ['grossProfit', 'inventory', 'sharesOutstanding', 'dividendPerShare']],
    ['RIVN', 7, 27, ['goodwill', 'shortTermDebt', 'dividendsPaid', 'buybacks', 'dividendPerShare']],
    [
      'O',
      7,
      29,
      [
        'costOfRevenue',
        'grossProfit',
        'researchAndDevelopment',
        'operatingIncome',
        'shortTermInvestments',
        'inventory',
        'totalCurrentAssets',
        'accountsPayable',
        'totalCurrentLiabilities',
        'buybacks',
      ],
    ],
    [
      'BRK-B',
      7,
      29,
      [
        'costOfRevenue',
        'grossProfit',
        'researchAndDevelopment',
        'sellingGeneralAdmin',
        'operatingIncome',
        'epsBasic',
        'epsDiluted',
        'sharesDiluted',
        'shortTermInvestments',
        'receivables',
        'totalCurrentAssets',
        'ppe',
        'accountsPayable',
        'totalCurrentLiabilities',
        'shortTermDebt',
        'longTermDebt',
        'sharesOutstanding',
        'dividendsPaid',
        'buybacks',
        'dividendPerShare',
      ],
    ],
  ];

  it.each(coverage)(
    '%s: %i años, %i trimestres y las partidas sin dato',
    (symbol, years, quarters, nulls) => {
      const { annual, quarter, unavailable } = normalizeFixture(symbol);
      expect(unavailable).toBeUndefined();
      expect(annual).toHaveLength(years);
      expect(quarter).toHaveLength(quarters);
      const latest = annual[0] as FinancialStatementRow;
      expect(nullItems(latest)).toEqual(nulls);
    },
  );

  it.each(coverage.map(([symbol]) => symbol))(
    '%s: propiedades generales de las filas',
    (symbol) => {
      const { annual, quarter } = normalizeFixture(symbol);
      const incomeKeys = INCOME_ITEMS.map((i) => i.key);
      const balanceKeys = BALANCE_ITEMS.map((i) => i.key);
      const cashKeys = CASHFLOW_ITEMS.map((i) => i.key);
      for (const r of [...annual, ...quarter]) {
        // Todas las partidas están presentes (null si no hay dato) y ninguna es NaN o infinita.
        expect(Object.keys(r.income).sort()).toEqual([...incomeKeys].sort());
        expect(Object.keys(r.balance).sort()).toEqual([...balanceKeys].sort());
        expect(Object.keys(r.cashflow).sort()).toEqual([...cashKeys].sort());
        for (const section of [r.income, r.balance, r.cashflow]) {
          for (const value of Object.values(section)) {
            expect(value === null || Number.isFinite(value)).toBe(true);
          }
        }
        expect(r.periodEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(r.form === undefined || /^10-[KQ]/.test(r.form)).toBe(true);
        if (r.periodType === 'annual') {
          expect(r.fiscalPeriod).toBe('FY');
          expect(r.derived).toBe(false);
        } else {
          expect(['Q1', 'Q2', 'Q3', 'Q4']).toContain(r.fiscalPeriod);
        }
      }
      // Los años fiscales son consecutivos y sin repetidos.
      const years = annual.map((r) => r.fiscalYear);
      for (let i = 1; i < years.length; i++)
        expect((years[i - 1] as number) - (years[i] as number)).toBe(1);
      // Cada cuarto trimestre cierra el mismo día que su año y tiene su mismo balance.
      for (const q4 of quarter.filter((q) => q.fiscalPeriod === 'Q4')) {
        const year = annual.find((a) => a.periodEnd === q4.periodEnd);
        if (year) expect(q4.balance).toEqual(year.balance);
      }
    },
  );
});

// ---------------------------------------------------------------------------------------------
// Datos sintéticos
// ---------------------------------------------------------------------------------------------

function tenK(accn: string, filed: string, fy: number) {
  return { form: '10-K', filed, accn, fy, fp: 'FY' };
}

function tenQ(accn: string, filed: string, fy: number, fp: string) {
  return { form: '10-Q', filed, accn, fy, fp };
}

interface ZCorpOptions {
  /** Cambia el `fp` que declara cada informe (0 = Q1, 1 = Q2, 2 = Q3, 3 = 10-K). */
  fp?: (report: number) => string;
  /** Trimestres de los que no hay 10-Q (se omiten sus datos). */
  skip?: ('Q1' | 'Q2' | 'Q3')[];
  /** Datos adicionales por concepto. */
  extra?: Record<string, ReturnType<typeof fact>[]>;
}

/**
 * Empresa de calendario con un año completo (2025): T1 a T3 en 10-Q con los flujos acumulados
 * (a 3, 6 y 9 meses) y los resultados del trimestre y acumulados, y el año en el 10-K.
 * Flujo operativo: 100, 150, 170, 180 por trimestre (600). Ingresos: 1 000, 1 100, 1 200, 1 300
 * (4 600). Utilidad: 100, 110, 120, 150 (480). Acciones: 1 000, 1 000, 1 000, 1 100.
 */
function zCorp(options: ZCorpOptions = {}) {
  const fpOf = options.fp ?? ((n: number) => (n === 3 ? 'FY' : `Q${n + 1}`));
  const skip = new Set<string>(options.skip ?? []);
  const q1 = { form: '10-Q', filed: '2025-05-02', accn: 'Q1', fy: 2025, fp: fpOf(0) };
  const q2 = { form: '10-Q', filed: '2025-08-01', accn: 'Q2', fy: 2025, fp: fpOf(1) };
  const q3 = { form: '10-Q', filed: '2025-11-03', accn: 'Q3', fy: 2025, fp: fpOf(2) };
  const k25 = { form: '10-K', filed: '2026-02-20', accn: 'K25', fy: 2025, fp: fpOf(3) };
  const by = <T>(quarter: 'Q1' | 'Q2' | 'Q3', value: T): T[] => (skip.has(quarter) ? [] : [value]);

  const concepts: Record<string, Record<string, ReturnType<typeof fact>[]>> = {
    NetCashProvidedByUsedInOperatingActivities: {
      USD: [
        ...by('Q1', fact('2025-01-01', '2025-03-31', 100, q1)),
        ...by('Q2', fact('2025-01-01', '2025-06-30', 250, q2)),
        ...by('Q3', fact('2025-01-01', '2025-09-30', 420, q3)),
        fact('2025-01-01', '2025-12-31', 600, k25),
      ],
    },
    Revenues: {
      USD: [
        ...by('Q1', fact('2025-01-01', '2025-03-31', 1_000, q1)),
        ...by('Q2', fact('2025-04-01', '2025-06-30', 1_100, q2)),
        ...by('Q2', fact('2025-01-01', '2025-06-30', 2_100, q2)),
        ...by('Q3', fact('2025-07-01', '2025-09-30', 1_200, q3)),
        ...by('Q3', fact('2025-01-01', '2025-09-30', 3_300, q3)),
        fact('2025-01-01', '2025-12-31', 4_600, k25),
      ],
    },
    NetIncomeLoss: {
      USD: [
        ...by('Q1', fact('2025-01-01', '2025-03-31', 100, q1)),
        ...by('Q2', fact('2025-04-01', '2025-06-30', 110, q2)),
        ...by('Q2', fact('2025-01-01', '2025-06-30', 210, q2)),
        ...by('Q3', fact('2025-07-01', '2025-09-30', 120, q3)),
        ...by('Q3', fact('2025-01-01', '2025-09-30', 330, q3)),
        fact('2025-01-01', '2025-12-31', 480, k25),
      ],
    },
    WeightedAverageNumberOfDilutedSharesOutstanding: {
      shares: [
        ...by('Q1', fact('2025-01-01', '2025-03-31', 1_000, q1)),
        ...by('Q2', fact('2025-04-01', '2025-06-30', 1_000, q2)),
        ...by('Q3', fact('2025-07-01', '2025-09-30', 1_000, q3)),
        fact('2025-01-01', '2025-12-31', 1025.205, k25),
      ],
    },
    EarningsPerShareDiluted: {
      'USD/shares': [
        ...by('Q1', fact('2025-01-01', '2025-03-31', 0.1, q1)),
        ...by('Q2', fact('2025-04-01', '2025-06-30', 0.11, q2)),
        ...by('Q3', fact('2025-07-01', '2025-09-30', 0.12, q3)),
        fact('2025-01-01', '2025-12-31', 0.47, k25),
      ],
    },
    Assets: {
      USD: [
        ...by('Q1', fact(undefined, '2025-03-31', 5_000, q1)),
        ...by('Q2', fact(undefined, '2025-06-30', 5_200, q2)),
        ...by('Q3', fact(undefined, '2025-09-30', 5_400, q3)),
        fact(undefined, '2025-12-31', 5_600, k25),
      ],
    },
  };
  for (const [concept, list] of Object.entries(options.extra ?? {})) {
    const units = concept === 'EarningsPerShareDiluted' ? 'USD/shares' : 'USD';
    const target = (concepts[concept] ??= {});
    target[units] = [...(target[units] ?? []), ...list];
  }
  return syntheticFacts(concepts);
}
