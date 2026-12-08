import { Injectable } from '@nestjs/common';
import type { PeriodType } from '@invertir/shared';

import { PrismaService } from '../prisma/prisma.service';
import type {
  EarningsDbRow,
  InstrumentLookup,
  ProfileRow,
  QuoteSnapshot,
  RecommendationDbRow,
  StatementDbRow,
  StatusRow,
} from './fundamentals.types';

/** Acceso a las tablas de fundamentales (solo lectura, salvo la solicitud de carga). */
@Injectable()
export class FundamentalsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Datos básicos del instrumento, o `null` si no existe. */
  findInstrument(symbol: string): Promise<InstrumentLookup | null> {
    return this.prisma.instrument.findUnique({
      where: { symbol },
      select: { id: true, symbol: true, type: true, currency: true },
    });
  }

  /** Fila de `fundamentals_status` del instrumento, o `null` si nunca se ha pedido la carga. */
  findStatus(instrumentId: number): Promise<StatusRow | null> {
    return this.prisma.fundamentalsStatus.findUnique({
      where: { instrumentId },
      select: {
        status: true,
        message: true,
        requestedAt: true,
        secFetchedAt: true,
        finnhubFetchedAt: true,
        updatedAt: true,
      },
    });
  }

  findProfile(instrumentId: number): Promise<ProfileRow | null> {
    return this.prisma.companyProfile.findUnique({
      where: { instrumentId },
      select: {
        cik: true,
        legalName: true,
        sicCode: true,
        sicDescription: true,
        industry: true,
        fiscalYearEnd: true,
        stateOfIncorporation: true,
        website: true,
        ipoDate: true,
        sharesOutstanding: true,
        marketCap: true,
        beta: true,
      },
    });
  }

  /** Última cotización guardada (`quotes_latest`), o `null` si el instrumento no se sigue. */
  findQuote(instrumentId: number): Promise<QuoteSnapshot | null> {
    return this.prisma.quoteLatest.findUnique({
      where: { instrumentId },
      select: { price: true, quotedAt: true },
    });
  }

  /** Los últimos `limit` periodos del tipo indicado, del más reciente al más antiguo. */
  findStatements(
    instrumentId: number,
    periodType: PeriodType,
    limit: number,
  ): Promise<StatementDbRow[]> {
    return this.prisma.financialStatement.findMany({
      where: { instrumentId, periodType },
      orderBy: { periodEnd: 'desc' },
      take: limit,
      select: {
        periodType: true,
        periodEnd: true,
        fiscalYear: true,
        fiscalPeriod: true,
        form: true,
        filedAt: true,
        derived: true,
        data: true,
      },
    });
  }

  findEarnings(instrumentId: number): Promise<EarningsDbRow[]> {
    return this.prisma.earningsReport.findMany({
      where: { instrumentId },
      orderBy: [{ fiscalYear: 'desc' }, { fiscalQuarter: 'desc' }],
      take: 40,
      select: {
        fiscalYear: true,
        fiscalQuarter: true,
        periodEnd: true,
        reportDate: true,
        epsActual: true,
        epsEstimate: true,
        revenueActual: true,
        revenueEstimate: true,
      },
    });
  }

  findRecommendations(instrumentId: number, limit: number): Promise<RecommendationDbRow[]> {
    return this.prisma.analystRecommendation.findMany({
      where: { instrumentId },
      orderBy: { period: 'desc' },
      take: limit,
      select: {
        period: true,
        strongBuy: true,
        buy: true,
        hold: true,
        sell: true,
        strongSell: true,
      },
    });
  }

  /**
   * Escribe la solicitud de carga (`requested_at = at`) si, y solo si, la fila sigue como la leyó
   * quien llama (`observed`). Devuelve `true` solo para quien la escribe.
   *
   * Es una escritura condicional (compare-and-swap) en una sola sentencia: de varias peticiones
   * simultáneas que vieron el mismo estado, solo una cambia la fila; las demás encuentran
   * `requested_at` ya cambiado y no hacen nada. Sin fila (`observed` nulo), `INSERT ... ON CONFLICT DO
   * NOTHING` hace lo mismo: solo una la crea, con estado `pending`. No toca `updated_at`: la
   * antigüedad de un `error` o de un `unavailable` es la de cuando el worker los escribió.
   */
  async recordRequest(
    instrumentId: number,
    observed: StatusRow | null,
    at: Date,
  ): Promise<boolean> {
    const atIso = at.toISOString();
    const written =
      observed === null
        ? await this.prisma.$executeRaw`
            INSERT INTO fundamentals_status (instrument_id, status, requested_at, updated_at)
            VALUES (${instrumentId}, 'pending', ${atIso}::timestamptz, ${atIso}::timestamptz)
            ON CONFLICT (instrument_id) DO NOTHING
          `
        : await this.prisma.$executeRaw`
            UPDATE fundamentals_status
            SET requested_at = ${atIso}::timestamptz
            WHERE instrument_id = ${instrumentId}
              AND status = ${observed.status}::fundamentals_state
              AND requested_at IS NOT DISTINCT FROM ${observed.requestedAt?.toISOString() ?? null}::timestamptz
              AND sec_fetched_at IS NOT DISTINCT FROM ${observed.secFetchedAt?.toISOString() ?? null}::timestamptz
          `;
    return written === 1;
  }
}
