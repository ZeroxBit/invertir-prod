import { Injectable } from '@nestjs/common';
import { supportsIntraday } from '@invertir/market-data';
import { Prisma } from '@prisma/client';

import { provisionalTimezoneFor } from '../instruments/candle-plan';
import { dailyWithProvisional } from '../instruments/instruments.repository';
import { RATIOS_ANNUAL_ROWS, RATIOS_QUARTER_ROWS } from '../fundamentals/ratios';
import type { StatementDbRow } from '../fundamentals/fundamentals.types';
import { PrismaService } from '../prisma/prisma.service';
import { SCREENER_CANDLES } from './screener-metrics';
import type { StatementSet } from './screener-row';
import type { UniverseRecord } from './screener.types';

/** Fila de estado financiero con el instrumento al que pertenece. */
type BatchStatementRow = StatementDbRow & { instrumentId: number };

/**
 * Acceso de LECTURA a los datos del filtro de acciones. Cada tipo de dato se lee con UNA consulta
 * para todo el universo (nunca una por valor), y no escribe ni avisa a nadie.
 */
@Injectable()
export class ScreenerRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * El universo: instrumentos activos de tipo `stock` o `etf` con cotización (`quotes_latest`) o con
   * perfil (`company_profiles`), con ambas cosas unidas. Sin orden definido.
   */
  loadUniverse(): Promise<UniverseRecord[]> {
    return this.prisma.$queryRaw<UniverseRecord[]>`
      SELECT
        i.id AS "id",
        i.symbol AS "symbol",
        i.name AS "name",
        i.type::text AS "type",
        i.exchange AS "exchange",
        i.currency AS "currency",
        q.price AS "price",
        q.change_percent AS "changePercent",
        q.volume AS "volume",
        q.quoted_at AS "quotedAt",
        (p.instrument_id IS NOT NULL) AS "hasProfile",
        p.industry AS "industry",
        p.market_cap AS "marketCap",
        p.shares_outstanding AS "sharesOutstanding",
        p.beta AS "beta",
        p.sic_code AS "sicCode",
        s.finnhub_fetched_at AS "profileFetchedAt"
      FROM instruments i
      LEFT JOIN quotes_latest q ON q.instrument_id = i.id
      LEFT JOIN company_profiles p ON p.instrument_id = i.id
      LEFT JOIN fundamentals_status s ON s.instrument_id = i.id
      WHERE i.is_active
        AND i.type IN ('stock', 'etf')
        AND (q.instrument_id IS NOT NULL OR p.instrument_id IS NOT NULL)
    `;
  }

  /**
   * Los últimos {@link SCREENER_CANDLES} cierres diarios de cada valor, en orden cronológico
   * ascendente, en UNA consulta (un `LATERAL` con `LIMIT` por valor). Los valores con intradía llevan
   * la vela diaria provisional de la sesión en curso, como la ficha (`dailyWithProvisional`); los de
   * solo cierre diario (los ETF irlandeses), las velas guardadas tal cual. Un valor sin velas no
   * aparece en el resultado.
   */
  async loadCloses(
    instruments: ReadonlyArray<Pick<UniverseRecord, 'id' | 'symbol'>>,
  ): Promise<Map<number, number[]>> {
    const intradayIds = instruments.filter((i) => supportsIntraday(i.symbol)).map((i) => i.id);
    const dailyOnlyIds = instruments.filter((i) => !supportsIntraday(i.symbol)).map((i) => i.id);
    const closes = new Map<number, number[]>();
    if (intradayIds.length + dailyOnlyIds.length === 0) return closes;

    // Acciones y ETF usan la misma zona horaria para la fecha de la sesión provisional.
    const timezone = provisionalTimezoneFor('stock');
    const rows = await this.prisma.$queryRaw<{ instrumentId: number; closes: number[] | null }[]>`
      SELECT u.id AS "instrumentId", k.closes AS "closes"
      FROM unnest(${intradayIds}::int[]) AS u(id)
      CROSS JOIN LATERAL (
        SELECT array_agg(s.close ORDER BY s.time) AS closes
        FROM (
          SELECT daily_candles.time, daily_candles.close
          FROM ${dailyWithProvisional(Prisma.raw('u.id'), timezone)}
          WHERE daily_candles.instrument_id = u.id
          ORDER BY daily_candles.time DESC
          LIMIT ${SCREENER_CANDLES}
        ) s
      ) k
      UNION ALL
      SELECT u.id AS "instrumentId", k.closes AS "closes"
      FROM unnest(${dailyOnlyIds}::int[]) AS u(id)
      CROSS JOIN LATERAL (
        SELECT array_agg(s.close ORDER BY s.time) AS closes
        FROM (
          SELECT d.time, d.close
          FROM candles_1d d
          WHERE d.instrument_id = u.id
          ORDER BY d.time DESC
          LIMIT ${SCREENER_CANDLES}
        ) s
      ) k
    `;
    for (const row of rows) {
      if (row.closes !== null && row.closes.length > 0) closes.set(row.instrumentId, row.closes);
    }
    return closes;
  }

  /**
   * Los estados financieros de varias acciones en UNA consulta: los últimos {@link
   * RATIOS_ANNUAL_ROWS} años y {@link RATIOS_QUARTER_ROWS} trimestres de cada una (los mismos que lee
   * la pestaña Ratios), del más reciente al más antiguo.
   */
  async loadStatements(instrumentIds: readonly number[]): Promise<Map<number, StatementSet>> {
    const statements = new Map<number, StatementSet>();
    if (instrumentIds.length === 0) return statements;

    const rows = await this.prisma.$queryRaw<BatchStatementRow[]>`
      SELECT
        t.instrument_id AS "instrumentId",
        t.period_type::text AS "periodType",
        t.period_end AS "periodEnd",
        t.fiscal_year AS "fiscalYear",
        t.fiscal_period AS "fiscalPeriod",
        t.form AS "form",
        t.filed_at AS "filedAt",
        t.derived AS "derived",
        t.data AS "data"
      FROM (
        SELECT
          fs.*,
          row_number() OVER (
            PARTITION BY fs.instrument_id, fs.period_type ORDER BY fs.period_end DESC
          ) AS rn
        FROM financial_statements fs
        WHERE fs.instrument_id = ANY(${[...instrumentIds]}::int[])
      ) t
      WHERE (t.period_type = 'annual' AND t.rn <= ${RATIOS_ANNUAL_ROWS})
         OR (t.period_type = 'quarter' AND t.rn <= ${RATIOS_QUARTER_ROWS})
      ORDER BY t.instrument_id, t.period_end DESC
    `;
    for (const { instrumentId, ...row } of rows) {
      let set = statements.get(instrumentId);
      if (set === undefined) {
        set = { annual: [], quarter: [] };
        statements.set(instrumentId, set);
      }
      set[row.periodType].push(row);
    }
    return statements;
  }
}
