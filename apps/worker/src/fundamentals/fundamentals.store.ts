import type {
  BalanceValues,
  CashflowValues,
  FinancialStatementRow,
  FiscalPeriod,
  IncomeValues,
} from '@invertir/shared';
import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import type {
  FinnhubSaveInput,
  FundamentalsStore,
  InstrumentRef,
  SecSaveInput,
  StatusRow,
  StockToCheck,
} from './store';

/** Fecha `YYYY-MM-DD` como `Date` a medianoche UTC (las columnas `@db.Date` no llevan hora). */
function dateOnly(iso: string | undefined | null): Date | null {
  if (!iso) return null;
  const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isoDay(date: Date | null): string | undefined {
  return date ? date.toISOString().slice(0, 10) : undefined;
}

/** Tiempo máximo de la transacción de guardado (por defecto Prisma da 5 s). */
const TRANSACTION_TIMEOUT_MS = 30_000;

/** Tablas de fundamentales con Prisma. */
@Injectable()
export class PrismaFundamentalsStore implements FundamentalsStore {
  constructor(private readonly prisma: PrismaService) {}

  async findInstrument(symbol: string): Promise<InstrumentRef | undefined> {
    const row = await this.prisma.instrument.findUnique({
      where: { symbol },
      select: { id: true, symbol: true, type: true, isActive: true },
    });
    return row ?? undefined;
  }

  async getStatus(instrumentId: number): Promise<StatusRow | undefined> {
    const row = await this.prisma.fundamentalsStatus.findUnique({ where: { instrumentId } });
    if (!row) return undefined;
    return {
      status: row.status,
      message: row.message,
      requestedAt: row.requestedAt,
      secFetchedAt: row.secFetchedAt,
      finnhubFetchedAt: row.finnhubFetchedAt,
      lastFiledAt: row.lastFiledAt,
      updatedAt: row.updatedAt,
    };
  }

  async markLoading(instrumentId: number, now: Date): Promise<void> {
    await this.prisma.fundamentalsStatus.upsert({
      where: { instrumentId },
      create: { instrumentId, status: 'loading', updatedAt: now },
      update: { status: 'loading', message: null, updatedAt: now },
    });
  }

  async finish(
    instrumentId: number,
    result: { status: 'unavailable' | 'error'; message: string; now: Date },
  ): Promise<void> {
    const data = {
      status: result.status,
      message: result.message,
      secFetchedAt: result.now,
      updatedAt: result.now,
    };
    await this.prisma.fundamentalsStatus.upsert({
      where: { instrumentId },
      create: { instrumentId, ...data },
      update: data,
    });
  }

  async keepReady(instrumentId: number, now: Date): Promise<void> {
    await this.prisma.fundamentalsStatus.updateMany({
      where: { instrumentId },
      data: { requestedAt: null, updatedAt: now },
    });
  }

  async saveSec(input: SecSaveInput): Promise<void> {
    const { instrumentId, profile, now } = input;
    await this.prisma.$transaction(
      async (tx) => {
        for (const [periodType, rows] of [
          ['annual', input.annual],
          ['quarter', input.quarter],
        ] as const) {
          // Se reemplazan todos los periodos de este tipo: así desaparecen los que ya no
          // corresponden (fuera de los últimos 12 ejercicios y 24 trimestres) y la carga es idempotente.
          await tx.financialStatement.deleteMany({ where: { instrumentId, periodType } });
          await tx.financialStatement.createMany({
            data: rows.map((row) => ({
              instrumentId,
              periodType,
              periodEnd: dateOnly(row.periodEnd) as Date,
              fiscalYear: row.fiscalYear,
              fiscalPeriod: row.fiscalPeriod,
              form: row.form ?? null,
              filedAt: row.filedAt ? new Date(row.filedAt) : null,
              accession: row.accession ?? null,
              derived: row.derived,
              data: {
                income: row.income,
                balance: row.balance,
                cashflow: row.cashflow,
              } as unknown as Prisma.InputJsonValue,
              updatedAt: now,
            })),
          });
        }

        // Los campos de Finnhub (industria, capitalización...) no se tocan aquí.
        const secFields = {
          cik: profile.cik,
          legalName: profile.legalName,
          sicCode: profile.sicCode ?? null,
          sicDescription: profile.sicDescription ?? null,
          fiscalYearEnd: profile.fiscalYearEnd ?? null,
          stateOfIncorporation: profile.stateOfIncorporation ?? null,
          updatedAt: now,
        };
        const existing = await tx.companyProfile.findUnique({ where: { instrumentId } });
        await tx.companyProfile.upsert({
          where: { instrumentId },
          create: { instrumentId, ...secFields, website: profile.website ?? null },
          update: { ...secFields, website: profile.website ?? existing?.website ?? null },
        });

        const status = {
          status: 'ready' as const,
          message: null,
          secFetchedAt: now,
          lastFiledAt: input.lastFiledAt,
          updatedAt: now,
        };
        await tx.fundamentalsStatus.upsert({
          where: { instrumentId },
          create: { instrumentId, ...status },
          update: status,
        });
      },
      { timeout: TRANSACTION_TIMEOUT_MS },
    );
  }

  async loadQuarterRows(instrumentId: number): Promise<FinancialStatementRow[]> {
    const rows = await this.prisma.financialStatement.findMany({
      where: { instrumentId, periodType: 'quarter' },
      orderBy: { periodEnd: 'desc' },
    });
    return rows.map((row) => {
      const data = (row.data ?? {}) as {
        income?: IncomeValues;
        balance?: BalanceValues;
        cashflow?: CashflowValues;
      };
      return {
        periodType: 'quarter',
        fiscalYear: row.fiscalYear,
        fiscalPeriod: row.fiscalPeriod as FiscalPeriod,
        periodEnd: isoDay(row.periodEnd) as string,
        ...(row.form ? { form: row.form } : {}),
        ...(row.filedAt ? { filedAt: row.filedAt.toISOString() } : {}),
        derived: row.derived,
        income: data.income ?? ({} as IncomeValues),
        balance: data.balance ?? ({} as BalanceValues),
        cashflow: data.cashflow ?? ({} as CashflowValues),
      };
    });
  }

  async saveFinnhub(input: FinnhubSaveInput): Promise<void> {
    const { instrumentId, now } = input;
    await this.prisma.$transaction(
      async (tx) => {
        const profile = await tx.companyProfile.findUnique({ where: { instrumentId } });
        if (profile) {
          const patch = input.profile;
          await tx.companyProfile.update({
            where: { instrumentId },
            data: {
              ...(patch.industry !== undefined ? { industry: patch.industry } : {}),
              ...(patch.ipoDate !== undefined ? { ipoDate: dateOnly(patch.ipoDate) } : {}),
              ...(patch.sharesOutstanding !== undefined
                ? { sharesOutstanding: patch.sharesOutstanding }
                : {}),
              ...(patch.marketCap !== undefined ? { marketCap: patch.marketCap } : {}),
              ...(patch.beta !== undefined ? { beta: patch.beta } : {}),
              // La web de la SEC manda: la de Finnhub solo rellena el hueco.
              ...(patch.website !== undefined && !profile.website
                ? { website: patch.website }
                : {}),
              updatedAt: now,
            },
          });
        }

        const earningsData = (report: FinnhubSaveInput['earnings'][number]) => ({
          periodEnd: dateOnly(report.periodEnd),
          reportDate: dateOnly(report.reportDate),
          epsActual: report.epsActual,
          epsEstimate: report.epsEstimate,
          revenueActual: report.revenueActual,
          revenueEstimate: report.revenueEstimate,
          updatedAt: now,
        });
        const upsertEarnings = (report: FinnhubSaveInput['earnings'][number]) =>
          tx.earningsReport.upsert({
            where: {
              instrumentId_fiscalYear_fiscalQuarter: {
                instrumentId,
                fiscalYear: report.fiscalYear,
                fiscalQuarter: report.fiscalQuarter,
              },
            },
            create: {
              instrumentId,
              fiscalYear: report.fiscalYear,
              fiscalQuarter: report.fiscalQuarter,
              ...earningsData(report),
            },
            update: earningsData(report),
          });
        for (const report of input.earnings) await upsertEarnings(report);

        if (input.next !== undefined) {
          // Las filas sin BPA real son "próximos resultados": solo puede haber la vigente.
          await tx.earningsReport.deleteMany({
            where: {
              instrumentId,
              epsActual: null,
              ...(input.next
                ? {
                    NOT: {
                      fiscalYear: input.next.fiscalYear,
                      fiscalQuarter: input.next.fiscalQuarter,
                    },
                  }
                : {}),
            },
          });
          if (input.next) await upsertEarnings(input.next);
        }

        for (const trend of input.recommendations) {
          const period = dateOnly(trend.period);
          if (!period) continue;
          const data = {
            strongBuy: trend.strongBuy,
            buy: trend.buy,
            hold: trend.hold,
            sell: trend.sell,
            strongSell: trend.strongSell,
            updatedAt: now,
          };
          await tx.analystRecommendation.upsert({
            where: { instrumentId_period: { instrumentId, period } },
            create: { instrumentId, period, ...data },
            update: data,
          });
        }

        if (input.fetched) {
          await tx.fundamentalsStatus.updateMany({
            where: { instrumentId },
            data: { finnhubFetchedAt: now },
          });
        }
      },
      { timeout: TRANSACTION_TIMEOUT_MS },
    );
  }

  async listPending(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<Array<{ symbol: string }>>`
      SELECT i.symbol
      FROM fundamentals_status s
      JOIN instruments i ON i.id = s.instrument_id
      WHERE i.is_active
        AND s.requested_at IS NOT NULL
        AND (s.sec_fetched_at IS NULL OR s.requested_at > s.sec_fetched_at)
      ORDER BY s.requested_at`;
    return rows.map((row) => row.symbol);
  }

  async listStuckLoading(olderThan: Date): Promise<string[]> {
    const rows = await this.prisma.fundamentalsStatus.findMany({
      where: { status: 'loading', updatedAt: { lt: olderThan }, instrument: { isActive: true } },
      select: { instrument: { select: { symbol: true } } },
      orderBy: { updatedAt: 'asc' },
    });
    return rows.map((row) => row.instrument.symbol);
  }

  async listStocksToCheck(): Promise<StockToCheck[]> {
    const rows = await this.prisma.instrument.findMany({
      where: {
        type: 'stock',
        isActive: true,
        OR: [{ isTracked: true }, { favorite: { isNot: null } }],
      },
      select: {
        id: true,
        symbol: true,
        fundamentalsStatus: { select: { status: true, lastFiledAt: true, secFetchedAt: true } },
      },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      symbol: row.symbol,
      status: row.fundamentalsStatus?.status ?? null,
      lastFiledAt: row.fundamentalsStatus?.lastFiledAt ?? null,
      secFetchedAt: row.fundamentalsStatus?.secFetchedAt ?? null,
    }));
  }
}
