import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import type { CalendarRow, CalendarSyncRow } from './calendar.types';

/** Acceso de LECTURA al calendario de resultados y a su estado de descarga. */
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
}
