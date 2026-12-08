import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import {
  normalizeFacts,
  parseSubmissions,
  type NormalizedFinancials,
} from '@invertir/fundamentals';
import type { PrismaClient } from '@prisma/client';
import type { Prisma } from '@prisma/client';

/**
 * Datos de fundamentales para los tests de integración, a partir de las fixtures REALES del paquete
 * `@invertir/fundamentals` (estados de la SEC y respuestas de Finnhub de AAPL, MSFT, JPM y WMT),
 * normalizadas con `normalizeFacts` igual que lo hará el worker.
 */

const FIXTURES = resolve(
  __dirname,
  '..',
  '..',
  '..',
  '..',
  'packages',
  'fundamentals',
  'test',
  'fixtures',
);

function readFixture<T>(folder: 'sec' | 'finnhub', name: string): T {
  const path = resolve(FIXTURES, folder, name);
  try {
    return JSON.parse(readFileSync(`${path}.json`, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return JSON.parse(gunzipSync(readFileSync(`${path}.json.gz`)).toString('utf8')) as T;
  }
}

/** Estados normalizados de una empresa de las fixtures. */
function normalized(symbol: string): NormalizedFinancials {
  return normalizeFacts(
    readFixture<Parameters<typeof normalizeFacts>[0]>('sec', `facts_${symbol}`),
  );
}

export const AAPL_NORMALIZED = normalized('AAPL');
export const MSFT_NORMALIZED = normalized('MSFT');
export const JPM_NORMALIZED = normalized('JPM');
export const WMT_NORMALIZED = normalized('WMT');

/** Acciones en circulación y capitalización de AAPL en Finnhub (`profile2`, en millones) en unidades. */
const AAPL_FINNHUB = readFixture<{
  shareOutstanding: number;
  marketCapitalization: number;
  finnhubIndustry: string;
  weburl: string;
  ipo: string;
}>('finnhub', 'profile2_AAPL');
export const AAPL_SHARES = Math.round(AAPL_FINNHUB.shareOutstanding * 1_000_000);
export const AAPL_MARKET_CAP = Math.round(AAPL_FINNHUB.marketCapitalization * 1_000_000);

/** Perfil implícito de JPM: sin cotización, el precio sale de capitalización / acciones. */
export const JPM_SHARES = 2_700_000_000;
export const JPM_MARKET_CAP = 810_000_000_000;

/** La beta que se siembra en el perfil de AAPL. */
export const AAPL_BETA = 1.1;

/** Antigüedades relativas a `now` con las que se siembran los estados de carga. */
const DAY = 86_400_000;

/** Fila de `fundamentals_status` lista para crear. */
interface StatusSeed {
  status: 'pending' | 'loading' | 'ready' | 'unavailable' | 'error';
  message?: string;
  requestedAt?: Date;
  secFetchedAt?: Date;
  finnhubFetchedAt?: Date;
  updatedAt?: Date;
}

/** Datos de la base de datos de un estado de la SEC normalizado. */
function statementData(
  instrumentId: number,
  rows: NormalizedFinancials['annual'],
): Prisma.FinancialStatementCreateManyInput[] {
  return rows.map((row) => ({
    instrumentId,
    periodType: row.periodType,
    periodEnd: new Date(`${row.periodEnd}T00:00:00.000Z`),
    fiscalYear: row.fiscalYear,
    fiscalPeriod: row.fiscalPeriod,
    form: row.form ?? null,
    filedAt: row.filedAt ? new Date(row.filedAt) : null,
    accession: row.accession ?? null,
    derived: row.derived,
    data: { income: row.income, balance: row.balance, cashflow: row.cashflow },
  }));
}

/**
 * Estados de la carga y datos de AAPL, MSFT, JPM y WMT (ver `seedFundamentals`). Se exporta para que
 * los tests recuperen el estado inicial entre pruebas.
 */
export function baselineStatuses(now: Date): Record<string, StatusSeed> {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  return {
    // Datos recientes: no se pide nada.
    AAPL: {
      status: 'ready',
      secFetchedAt: ago(DAY),
      finnhubFetchedAt: ago(DAY),
      updatedAt: ago(DAY),
    },
    JPM: {
      status: 'ready',
      secFetchedAt: ago(2 * DAY),
      finnhubFetchedAt: ago(2 * DAY),
      updatedAt: ago(2 * DAY),
    },
    WMT: { status: 'ready', secFetchedAt: ago(DAY), updatedAt: ago(DAY) },
    // Datos de hace 10 días (más de 7): se piden de nuevo, y mientras tanto se sirven.
    MSFT: {
      status: 'ready',
      secFetchedAt: ago(10 * DAY),
      finnhubFetchedAt: ago(10 * DAY),
      updatedAt: ago(10 * DAY),
    },
  };
}

/** Crea las filas de `fundamentals_status` indicadas (por símbolo) con sus fechas. */
export async function writeStatuses(
  prisma: PrismaClient,
  idOf: (symbol: string) => number,
  statuses: Record<string, StatusSeed>,
): Promise<void> {
  for (const [symbol, seed] of Object.entries(statuses)) {
    await prisma.fundamentalsStatus.create({
      data: {
        instrumentId: idOf(symbol),
        status: seed.status,
        message: seed.message ?? null,
        requestedAt: seed.requestedAt ?? null,
        secFetchedAt: seed.secFetchedAt ?? null,
        finnhubFetchedAt: seed.finnhubFetchedAt ?? null,
        updatedAt: seed.updatedAt ?? new Date(),
      },
    });
  }
}

/**
 * Siembra los fundamentales:
 *
 * - AAPL: perfil de la SEC (`submissions`) y de Finnhub, estados anuales y trimestrales, resultados
 *   (con una próxima fecha) y recomendaciones. Tiene cotización en la semilla de instrumentos.
 * - MSFT: estados y perfil mínimo, con datos de hace 10 días ("stale"). Tiene cotización.
 * - JPM: entidad financiera (SIC 6022), sin cotización: el precio sale del perfil.
 * - WMT: estados y un perfil sin capitalización ni acciones, sin cotización: no hay precio.
 *
 * La partida `shortTermDebt` se quita del año más antiguo de AAPL (como en las filas antiguas).
 */
export async function seedFundamentals(
  prisma: PrismaClient,
  idOf: (symbol: string) => number,
  now: Date,
): Promise<void> {
  for (const [symbol, data] of [
    ['AAPL', AAPL_NORMALIZED],
    ['MSFT', MSFT_NORMALIZED],
    ['JPM', JPM_NORMALIZED],
    ['WMT', WMT_NORMALIZED],
  ] as const) {
    const id = idOf(symbol);
    await prisma.financialStatement.createMany({
      data: [...statementData(id, data.annual), ...statementData(id, data.quarter)],
    });
  }

  // Una fila antigua sin shortTermDebt (la partida se añadió después de los primeros datos).
  const oldest = AAPL_NORMALIZED.annual[AAPL_NORMALIZED.annual.length - 1];
  if (oldest) {
    const balance: Record<string, number | null> = { ...oldest.balance };
    delete balance.shortTermDebt;
    await prisma.financialStatement.update({
      where: {
        instrumentId_periodType_periodEnd: {
          instrumentId: idOf('AAPL'),
          periodType: 'annual',
          periodEnd: new Date(`${oldest.periodEnd}T00:00:00.000Z`),
        },
      },
      data: { data: { income: oldest.income, balance, cashflow: oldest.cashflow } },
    });
  }

  const submissions = (symbol: string) =>
    parseSubmissions(
      readFixture<Parameters<typeof parseSubmissions>[0]>('sec', `submissions_${symbol}`),
    );
  const aapl = submissions('AAPL');
  const jpm = submissions('JPM');
  const profile = (symbol: string, info: ReturnType<typeof submissions>) => ({
    instrumentId: idOf(symbol),
    cik: info?.profile.cik ?? '0000000000',
    legalName: info?.profile.legalName ?? symbol,
    sicCode: info?.profile.sicCode ?? null,
    sicDescription: info?.profile.sicDescription ?? null,
    fiscalYearEnd: info?.profile.fiscalYearEnd ?? null,
    stateOfIncorporation: info?.profile.stateOfIncorporation ?? null,
  });
  await prisma.companyProfile.createMany({
    data: [
      {
        ...profile('AAPL', aapl),
        industry: AAPL_FINNHUB.finnhubIndustry,
        website: AAPL_FINNHUB.weburl,
        ipoDate: new Date(`${AAPL_FINNHUB.ipo}T00:00:00.000Z`),
        sharesOutstanding: AAPL_SHARES,
        marketCap: AAPL_MARKET_CAP,
        beta: AAPL_BETA,
      },
      {
        ...profile('JPM', jpm),
        sharesOutstanding: JPM_SHARES,
        marketCap: JPM_MARKET_CAP,
      },
      // Sin capitalización ni acciones: sin cotización tampoco hay precio.
      {
        ...profile('WMT', undefined),
        cik: '0000104169',
        legalName: 'Walmart Inc.',
        sicCode: '5331',
      },
      {
        ...profile('MSFT', undefined),
        cik: '0000789019',
        legalName: 'Microsoft Corp',
        sicCode: '7372',
      },
    ],
  });

  const earnings = readFixture<
    Array<{ actual: number; estimate: number; period: string; year: number; quarter: number }>
  >('finnhub', 'earnings_AAPL');
  await prisma.earningsReport.createMany({
    data: [
      ...earnings.map((row) => ({
        instrumentId: idOf('AAPL'),
        fiscalYear: row.year,
        fiscalQuarter: row.quarter,
        periodEnd: new Date(`${row.period}T00:00:00.000Z`),
        reportDate: new Date(`${row.period}T00:00:00.000Z`),
        epsActual: row.actual,
        epsEstimate: row.estimate,
      })),
      // La próxima fecha prevista (todavía sin BPA real), posterior al "ahora" de los tests.
      {
        instrumentId: idOf('AAPL'),
        fiscalYear: 2027,
        fiscalQuarter: 1,
        periodEnd: new Date('2026-12-31T00:00:00.000Z'),
        reportDate: new Date('2027-01-29T00:00:00.000Z'),
        epsActual: null,
        epsEstimate: 2.45,
        revenueActual: null,
        revenueEstimate: 135_000_000_000,
      },
    ],
  });

  const recommendations = readFixture<
    Array<{
      period: string;
      strongBuy: number;
      buy: number;
      hold: number;
      sell: number;
      strongSell: number;
    }>
  >('finnhub', 'recommendation_AAPL');
  await prisma.analystRecommendation.createMany({
    data: recommendations.map((row) => ({
      instrumentId: idOf('AAPL'),
      period: new Date(`${row.period}T00:00:00.000Z`),
      strongBuy: row.strongBuy,
      buy: row.buy,
      hold: row.hold,
      sell: row.sell,
      strongSell: row.strongSell,
    })),
  });

  await writeStatuses(prisma, idOf, baselineStatuses(now));
}
