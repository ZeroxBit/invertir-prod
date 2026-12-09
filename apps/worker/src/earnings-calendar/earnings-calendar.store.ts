import type { FinnhubCalendarEvent } from '@invertir/fundamentals';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { EARNINGS_CALENDAR_BATCH_SIZE } from '../constants';
import { PrismaService } from '../prisma/prisma.service';
import type { DayRange } from './days';
import type { CalendarSyncRow, EarningsCalendarStore, FailedClose, SaveRangeResult } from './store';

/** Tiempo máximo de la transacción de guardado de un trozo (por defecto Prisma da 5 s). */
const TRANSACTION_TIMEOUT_MS = 30_000;

const iso = (date: Date): string => date.toISOString();
const day = (date: Date | null): string | null => (date ? date.toISOString().slice(0, 10) : null);

/** Divide una lista en lotes de como mucho `size` elementos. */
function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    result.push(items.slice(start, start + size));
  }
  return result;
}

/** Tablas del calendario de resultados con Prisma. */
@Injectable()
export class PrismaEarningsCalendarStore implements EarningsCalendarStore {
  constructor(private readonly prisma: PrismaService) {}

  async getSync(): Promise<CalendarSyncRow | undefined> {
    const row = await this.prisma.earningsCalendarSync.findUnique({ where: { id: 1 } });
    if (!row) return undefined;
    return {
      status: row.status,
      message: row.message,
      fetchedAt: row.fetchedAt,
      coveredFrom: day(row.coveredFrom),
      coveredTo: day(row.coveredTo),
      updatedAt: row.updatedAt,
    };
  }

  async markLoading(now: Date): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO earnings_calendar_sync (id, status, updated_at)
      VALUES (1, 'loading', ${iso(now)}::timestamptz)
      ON CONFLICT (id) DO UPDATE SET
        status = CASE WHEN earnings_calendar_sync.status = 'ready' THEN 'ready'::calendar_state
                      ELSE 'loading'::calendar_state END,
        message = CASE WHEN earnings_calendar_sync.status = 'ready'
                       THEN earnings_calendar_sync.message ELSE NULL END,
        updated_at = CASE WHEN earnings_calendar_sync.status = 'ready'
                          THEN earnings_calendar_sync.updated_at ELSE ${iso(now)}::timestamptz END
    `;
  }

  async countInRange(range: DayRange): Promise<number> {
    return this.prisma.earningsCalendarEvent.count({
      where: {
        reportDate: {
          gte: new Date(`${range.from}T00:00:00.000Z`),
          lte: new Date(`${range.to}T00:00:00.000Z`),
        },
      },
    });
  }

  async replaceRange(input: {
    range: DayRange;
    events: readonly FinnhubCalendarEvent[];
  }): Promise<SaveRangeResult> {
    const { range, events } = input;
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          DELETE FROM earnings_calendar
          WHERE report_date >= ${range.from}::date AND report_date <= ${range.to}::date
        `;
        const total: SaveRangeResult = { inserted: 0, rejected: 0 };
        for (const batch of chunks(events, EARNINGS_CALENDAR_BATCH_SIZE)) {
          const result = await this.insertBatch(tx, batch);
          total.inserted += result.inserted;
          total.rejected += result.rejected;
        }
        return total;
      },
      { timeout: TRANSACTION_TIMEOUT_MS },
    );
  }

  async deleteBefore(cutoff: string): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM earnings_calendar WHERE report_date < ${cutoff}::date
    `;
  }

  async finishOk(input: { now: Date; window: DayRange; retentionFloor: string }): Promise<void> {
    const { now, window, retentionFloor } = input;
    await this.prisma.$executeRaw`
      INSERT INTO earnings_calendar_sync
        (id, status, message, fetched_at, covered_from, covered_to, updated_at)
      VALUES (
        1, 'ready', NULL, ${iso(now)}::timestamptz,
        GREATEST(${window.from}::date, ${retentionFloor}::date), ${window.to}::date,
        ${iso(now)}::timestamptz
      )
      ON CONFLICT (id) DO UPDATE SET
        status = 'ready', message = NULL,
        fetched_at = ${iso(now)}::timestamptz, updated_at = ${iso(now)}::timestamptz,
        covered_to = ${window.to}::date,
        covered_from = GREATEST(
          LEAST(COALESCE(earnings_calendar_sync.covered_from, ${window.from}::date), ${window.from}::date),
          ${retentionFloor}::date
        )
    `;
  }

  async closeFailed(close: FailedClose): Promise<void> {
    const { status, message, now } = close;
    await this.prisma.$executeRaw`
      INSERT INTO earnings_calendar_sync (id, status, message, updated_at)
      VALUES (1, ${status}::calendar_state, ${message}, ${iso(now)}::timestamptz)
      ON CONFLICT (id) DO UPDATE SET
        status = EXCLUDED.status, message = EXCLUDED.message, updated_at = EXCLUDED.updated_at
    `;
  }

  async markUnavailable(message: string, now: Date): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO earnings_calendar_sync (id, status, message, updated_at)
      VALUES (1, 'unavailable', ${message}, ${iso(now)}::timestamptz)
      ON CONFLICT (id) DO UPDATE SET
        status = 'unavailable', message = ${message}, updated_at = ${iso(now)}::timestamptz
      WHERE NOT (
        earnings_calendar_sync.status = 'unavailable'
        AND earnings_calendar_sync.message IS NOT DISTINCT FROM ${message}
      )
    `;
  }

  async restoreUnavailable(message: string, now: Date): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE earnings_calendar_sync
      SET status = 'pending', message = NULL, updated_at = ${iso(now)}::timestamptz
      WHERE status = 'unavailable' AND message = ${message}
    `;
  }

  /**
   * Inserta un lote (hasta {@link EARNINGS_CALENDAR_BATCH_SIZE}) con UNA sola sentencia. Solo entran las
   * filas que cumplen los mismos predicados que los CHECK de la tabla: la BD nunca deshace el trozo
   * por una fila mal formada; las que no pasan se cuentan en `rejected`.
   */
  private async insertBatch(
    tx: Prisma.TransactionClient,
    batch: readonly FinnhubCalendarEvent[],
  ): Promise<SaveRangeResult> {
    if (batch.length === 0) return { inserted: 0, rejected: 0 };
    const rows = await tx.$queryRaw<Array<{ valid: number; inserted: number }>>`
      WITH incoming AS (
        SELECT t.symbol, t.report_date::date AS report_date, NULLIF(t.hour, '')::earnings_hour AS hour,
               t.fiscal_year, t.fiscal_quarter, t.eps_estimate, t.eps_actual,
               t.revenue_estimate, t.revenue_actual
        FROM unnest(
          ${batch.map((event) => event.symbol)}::text[],
          ${batch.map((event) => event.date)}::text[],
          ${batch.map((event) => event.hour)}::text[],
          ${batch.map((event) => event.fiscalYear)}::int[],
          ${batch.map((event) => event.fiscalQuarter)}::int[],
          ${batch.map((event) => event.epsEstimate)}::float8[],
          ${batch.map((event) => event.epsActual)}::float8[],
          ${batch.map((event) => event.revenueEstimate)}::float8[],
          ${batch.map((event) => event.revenueActual)}::float8[]
        ) AS t(symbol, report_date, hour, fiscal_year, fiscal_quarter, eps_estimate, eps_actual,
               revenue_estimate, revenue_actual)
      ), valid AS (
        SELECT * FROM incoming
        WHERE symbol ~ '^[A-Z0-9][A-Z0-9./-]{0,19}$' AND symbol NOT LIKE '%..%'
          AND (fiscal_quarter IS NULL OR fiscal_quarter BETWEEN 1 AND 4)
          AND (fiscal_year IS NULL OR fiscal_year BETWEEN 1990 AND 2100)
          AND (eps_estimate IS NULL OR abs(eps_estimate) < 'Infinity'::double precision)
          AND (eps_actual IS NULL OR abs(eps_actual) < 'Infinity'::double precision)
          AND (revenue_estimate IS NULL
               OR (revenue_estimate >= 0 AND revenue_estimate < 'Infinity'::double precision))
          AND (revenue_actual IS NULL
               OR (revenue_actual >= 0 AND revenue_actual < 'Infinity'::double precision))
      ), inserted AS (
        INSERT INTO earnings_calendar (symbol, report_date, hour, fiscal_year, fiscal_quarter,
                                       eps_estimate, eps_actual, revenue_estimate, revenue_actual)
        SELECT symbol, report_date, hour, fiscal_year, fiscal_quarter,
               eps_estimate, eps_actual, revenue_estimate, revenue_actual
        FROM valid
        ON CONFLICT (symbol, report_date) DO NOTHING
        RETURNING 1
      )
      SELECT (SELECT count(*) FROM valid)::int AS valid,
             (SELECT count(*) FROM inserted)::int AS inserted
    `;
    const row = rows[0];
    return { inserted: row?.inserted ?? 0, rejected: batch.length - (row?.valid ?? 0) };
  }
}
