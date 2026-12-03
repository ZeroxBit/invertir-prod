import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { overviewQuery } from './overview.query';
import type { OverviewRow, OverviewSqlRow } from './markets.types';

/** Convierte una fila plana de la consulta en un {@link OverviewRow}. */
export function toOverviewRow(row: OverviewSqlRow): OverviewRow {
  const hasQuote = row.price !== null && row.quotedAt !== null;
  return {
    instrument: {
      symbol: row.symbol,
      name: row.name,
      exchange: row.exchange,
      type: row.type,
      currency: row.currency,
      ...(row.micCode !== null && { micCode: row.micCode }),
    },
    quote: hasQuote
      ? {
          price: row.price as number,
          change: row.change as number,
          changePercent: row.changePercent as number,
          volume: row.volume as number,
          previousClose: row.previousClose as number,
          dayHigh: row.dayHigh as number,
          dayLow: row.dayLow as number,
          quotedAt: row.quotedAt as Date,
        }
      : null,
    closes: row.closes ?? [],
  };
}

/** Acceso a la BD de la portada de mercados. */
@Injectable()
export class MarketsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Instrumentos seguidos y activos con su última cotización y sus últimos
   * `SPARKLINE_SESSIONS` cierres diarios, todo en UNA consulta (ver `overviewQuery`).
   */
  async listTracked(): Promise<OverviewRow[]> {
    const rows = await this.prisma.$queryRaw<OverviewSqlRow[]>(
      overviewQuery({
        where: Prisma.sql`i.is_tracked AND i.is_active`,
        orderBy: Prisma.sql`i.symbol`,
      }),
    );
    return rows.map(toOverviewRow);
  }
}
