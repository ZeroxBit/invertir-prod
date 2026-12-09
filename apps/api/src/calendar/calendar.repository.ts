import { Injectable } from '@nestjs/common';
import { openQuantities } from '@invertir/portfolio';
import { Prisma } from '@prisma/client';

import { LEDGER_ROW_SELECT, toLedgerRow } from '../portfolio/transactions.repository';
import { PrismaService } from '../prisma/prisma.service';
import type { CalendarRow, CalendarSyncRow } from './calendar.types';

/** Acceso de LECTURA al calendario de resultados, su estado de descarga y «mis valores». */
@Injectable()
export class CalendarRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Las filas del calendario entre dos fechas (inclusive), opcionalmente de un solo símbolo, unidas
   * con el catálogo por símbolo (`instruments.symbol` es único): UNA consulta para todas las filas.
   * Sin orden definido (lo ordena el servicio con `compareEarningsItems`). Si el símbolo no está en
   * el catálogo, `name` y `type` son `null`.
   *
   * Usa el índice de `report_date` (rango) o la clave primaria `(symbol, report_date)` (símbolo).
   */
  rows(from: string, to: string, symbol?: string): Promise<CalendarRow[]> {
    const symbolFilter = symbol === undefined ? Prisma.empty : Prisma.sql`AND c.symbol = ${symbol}`;
    return this.prisma.$queryRaw<CalendarRow[]>`
      SELECT
        c.symbol AS "symbol",
        to_char(c.report_date, 'YYYY-MM-DD') AS "date",
        c.hour::text AS "hour",
        c.fiscal_year AS "fiscalYear",
        c.fiscal_quarter AS "fiscalQuarter",
        c.eps_estimate AS "epsEstimate",
        c.eps_actual AS "epsActual",
        c.revenue_estimate AS "revenueEstimate",
        c.revenue_actual AS "revenueActual",
        i.name AS "name",
        i.type::text AS "type"
      FROM earnings_calendar c
      LEFT JOIN instruments i ON i.symbol = c.symbol
      WHERE c.report_date >= ${from}::date
        AND c.report_date <= ${to}::date
        ${symbolFilter}
    `;
  }

  /** La fila única del estado de la descarga, o `null` si el worker todavía no la ha creado. */
  sync(): Promise<CalendarSyncRow | null> {
    return this.prisma.earningsCalendarSync.findUnique({
      where: { id: 1 },
      select: {
        status: true,
        message: true,
        fetchedAt: true,
        coveredFrom: true,
        coveredTo: true,
      },
    });
  }

  /**
   * Los símbolos de «mis valores»: los favoritos y los que tienen una posición ABIERTA en el
   * portafolio. La posición abierta la decide la misma lógica del portafolio (`openQuantities` de
   * `@invertir/portfolio`: compras, ventas y splits; una posición cerrada o reducida a cero no
   * cuenta). No pide cotizaciones.
   */
  async mySymbols(): Promise<Set<string>> {
    const [favorites, records] = await Promise.all([
      this.prisma.favorite.findMany({ select: { instrument: { select: { symbol: true } } } }),
      this.prisma.transaction.findMany({ select: LEDGER_ROW_SELECT }),
    ]);
    const symbols = new Set(favorites.map((favorite) => favorite.instrument.symbol));

    const openIds = [...openQuantities(records.map(toLedgerRow)).keys()];
    if (openIds.length > 0) {
      const instruments = await this.prisma.instrument.findMany({
        where: { id: { in: openIds } },
        select: { symbol: true },
      });
      for (const instrument of instruments) symbols.add(instrument.symbol);
    }
    return symbols;
  }
}
