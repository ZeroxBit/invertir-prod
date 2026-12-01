import { Injectable } from '@nestjs/common';
import { SPARKLINE_SESSIONS } from '@invertir/shared';

import { PrismaService } from '../prisma/prisma.service';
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
   * {@link SPARKLINE_SESSIONS} cierres diarios, todo en UNA consulta: la cotización con un
   * `LEFT JOIN` y los cierres con un `LEFT JOIN LATERAL` que lee, por instrumento, solo las últimas
   * velas por la clave primaria `(instrument_id, time)` (sin una consulta por instrumento).
   */
  async listTracked(): Promise<OverviewRow[]> {
    const rows = await this.prisma.$queryRaw<OverviewSqlRow[]>`
      SELECT
        i.symbol, i.name, i.exchange, i.type::text AS type, i.currency, i.mic_code AS "micCode",
        q.price, q.change, q.change_percent AS "changePercent", q.volume,
        q.previous_close AS "previousClose", q.day_high AS "dayHigh", q.day_low AS "dayLow",
        q.quoted_at AS "quotedAt",
        s.closes
      FROM instruments i
      LEFT JOIN quotes_latest q ON q.instrument_id = i.id
      LEFT JOIN LATERAL (
        SELECT array_agg(last_closes.close ORDER BY last_closes.time) AS closes
        FROM (
          SELECT c.close, c.time
          FROM candles_1d c
          WHERE c.instrument_id = i.id
          ORDER BY c.time DESC
          LIMIT ${SPARKLINE_SESSIONS}
        ) AS last_closes
      ) AS s ON TRUE
      WHERE i.is_tracked AND i.is_active
      ORDER BY i.symbol
    `;
    return rows.map(toOverviewRow);
  }
}
