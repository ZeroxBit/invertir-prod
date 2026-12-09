import { Injectable } from '@nestjs/common';
import { toUnixSeconds, type Candle } from '@invertir/shared';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import type { CandlePlan, CandleSource } from './candle-plan';
import {
  INSTRUMENT_SELECT,
  type FindCandlesParams,
  type InstrumentRecord,
  type SearchRow,
  type StatsRow,
} from './instruments.types';

/** Días de velas diarias con los que se calculan las estadísticas (máximo y mínimo de 52 semanas). */
export const STATS_PERIOD_DAYS = 365;

/** Sesiones con las que se calcula el volumen medio de las estadísticas. */
export const AVERAGE_VOLUME_SESSIONS = 30;

/**
 * Fuente de las velas diarias CON la provisional de la sesión en curso: una tabla derivada con las
 * columnas de `candles_1d` (`daily_candles`) que une las velas guardadas y, por cada sesión de
 * `candles_1m` POSTERIOR a la última vela diaria, una vela agregada de sus velas de 1 minuto
 * (`first(open)`, `max(high)`, `min(low)`, `last(close)` y `sum(volume)`).
 *
 * - La fecha de la sesión es la fecha local de `timezone` de cada vela de 1 minuto, y el `time` de
 *   la vela provisional, las 00:00 UTC de esa fecha (la convención de las velas diarias).
 * - La provisional es "posterior": su `time` es mayor que el de la última vela diaria. Cuando el
 *   worker escribe la vela real de esa sesión, tienen el mismo `time` y la provisional deja de
 *   salir sola, sin duplicarse.
 * - Sin ninguna vela diaria no hay provisionales (no hay "última" con la que comparar) y las velas de
 *   1 minuto que se leen son solo las posteriores a la última vela diaria, no todo el histórico.
 *
 * Como sustituye a la tabla `candles_1d`, las consultas de `1d`, `1w` y `1M` usan la misma lógica.
 *
 * `instrumentId` es un número (el instrumento de una consulta) o una expresión SQL (por ejemplo,
 * `Prisma.raw('u.id')` dentro de un `LATERAL`, para leer las velas de muchos instrumentos en una
 * sola consulta, como hace el filtro de acciones).
 */
export function dailyWithProvisional(
  instrumentId: number | Prisma.Sql,
  timezone: string,
): Prisma.Sql {
  return Prisma.sql`(
    SELECT d.instrument_id, d.time, d.open, d.high, d.low, d.close, d.volume
    FROM candles_1d d
    WHERE d.instrument_id = ${instrumentId}
    UNION ALL
    SELECT ${instrumentId}::int AS instrument_id, p.session_time AS time,
           p.open, p.high, p.low, p.close, p.volume
    FROM (
      SELECT
        (m.session_date::timestamp AT TIME ZONE 'UTC') AS session_time,
        first(m.open, m.time) AS open,
        max(m.high) AS high,
        min(m.low) AS low,
        last(m.close, m.time) AS close,
        sum(m.volume) AS volume
      FROM (
        SELECT (c.time AT TIME ZONE ${timezone}::text)::date AS session_date,
               c.time, c.open, c.high, c.low, c.close, c.volume
        FROM candles_1m c
        WHERE c.instrument_id = ${instrumentId}
          AND c.time >= (SELECT max(time) FROM candles_1d WHERE instrument_id = ${instrumentId})
                        + INTERVAL '24 hours'
      ) m
      GROUP BY m.session_date
    ) p
    WHERE p.session_time > (SELECT max(time) FROM candles_1d WHERE instrument_id = ${instrumentId})
  ) AS daily_candles`;
}

/** Fuente SQL de un plan: la tabla, o las velas diarias con la provisional (ver arriba). */
function sourceOf(plan: CandlePlan, instrumentId: number): Prisma.Sql {
  if (plan.source === 'candles_1d' && plan.provisionalTimezone !== undefined) {
    return dailyWithProvisional(instrumentId, plan.provisionalTimezone);
  }
  return SOURCE_TABLES[plan.source];
}

/** Nombres de tabla fijos: el SQL nunca recibe un nombre de tabla que venga del usuario. */
const SOURCE_TABLES: Record<CandleSource, Prisma.Sql> = {
  candles_1m: Prisma.raw('candles_1m'),
  candles_1d: Prisma.raw('candles_1d'),
};

/** Fila de velas tal como la devuelve PostgreSQL (`time` es el inicio de la vela). */
interface CandleRow {
  time: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/**
 * Escapa `\`, `%` y `_` de un texto para usarlo dentro de un patrón `LIKE`/`ILIKE`, de modo que
 * el usuario no pueda colar comodines (la barra invertida es el carácter de escape por defecto).
 */
export function escapeLikePattern(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

/**
 * Acceso a la BD de instrumentos, cotizaciones y velas. Todo el SQL de la API de mercado vive
 * aquí. Los valores siempre van como parámetros (plantillas de `$queryRaw` y `Prisma.sql`):
 * nunca se concatena texto del usuario.
 */
@Injectable()
export class InstrumentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Busca un instrumento por símbolo canónico, con su última cotización. */
  findBySymbol(symbol: string): Promise<InstrumentRecord | null> {
    return this.prisma.instrument.findUnique({
      where: { symbol },
      select: INSTRUMENT_SELECT,
    });
  }

  /**
   * Estadísticas de las velas diarias desde `since` (una sola consulta agregada): mayor `high`,
   * menor `low`, número de velas y volumen medio de las últimas {@link AVERAGE_VOLUME_SESSIONS}
   * (`null` si todas tienen volumen 0, como las de divisas y cripto).
   */
  async findStats(instrumentId: number, since: Date): Promise<StatsRow> {
    const [row] = await this.prisma.$queryRaw<StatsRow[]>`
      WITH period AS (
        SELECT high, low, volume, row_number() OVER (ORDER BY time DESC) AS session_rank
        FROM candles_1d
        WHERE instrument_id = ${instrumentId} AND time >= ${since.toISOString()}::timestamptz
      )
      SELECT
        max(high) AS "high",
        min(low) AS "low",
        count(*)::int AS "sessions",
        CASE
          WHEN max(volume) FILTER (WHERE session_rank <= ${AVERAGE_VOLUME_SESSIONS}) > 0
          THEN avg(volume) FILTER (WHERE session_rank <= ${AVERAGE_VOLUME_SESSIONS})
        END AS "averageVolume"
      FROM period
    `;
    return row ?? { high: null, low: null, sessions: 0, averageVolume: null };
  }

  /**
   * Máximo y mínimo de las velas diarias desde `since` de VARIOS instrumentos, en una sola consulta.
   * Es {@link findStats} por lotes, con la misma definición (velas de `candles_1d`, sin la
   * provisional): un instrumento sin velas en el periodo no aparece en el resultado.
   */
  async findStatsMany(
    instrumentIds: readonly number[],
    since: Date,
  ): Promise<Map<number, { high: number; low: number }>> {
    const stats = new Map<number, { high: number; low: number }>();
    if (instrumentIds.length === 0) return stats;
    const rows = await this.prisma.$queryRaw<{ instrumentId: number; high: number; low: number }[]>`
      SELECT instrument_id AS "instrumentId", max(high) AS "high", min(low) AS "low"
      FROM candles_1d
      WHERE instrument_id = ANY(${[...instrumentIds]}::int[])
        AND time >= ${since.toISOString()}::timestamptz
      GROUP BY instrument_id
    `;
    for (const row of rows) stats.set(row.instrumentId, { high: row.high, low: row.low });
    return stats;
  }

  /**
   * Busca instrumentos activos por símbolo o nombre.
   *
   * Candidatos: símbolo que empieza por el texto, nombre que lo contiene, o símbolo/nombre
   * parecidos (operador `%` de `pg_trgm`). Orden:
   *
   * 1. símbolo exacto;
   * 2. símbolo con ese prefijo;
   * 3. instrumentos SEGUIDOS (`is_tracked`, los que el worker mantiene al día) con una relevancia
   *    mínima: el nombre contiene el texto o el símbolo o el nombre superan el umbral de
   *    similitud de `pg_trgm`. Sin esa condición, un seguido que no tiene nada que ver subiría
   *    por el mero hecho de estar seguido. Sin este criterio, con el catálogo completo, los
   *    nombres cortos ganan en similitud y `vanguard` devolvía VDE, VOO y VB antes que los ETF
   *    Vanguard que sigue el usuario;
   * 4. mayor similitud con el símbolo o el nombre;
   * 5. símbolo, para un orden estable.
   */
  search(query: string, limit: number): Promise<SearchRow[]> {
    const escaped = escapeLikePattern(query);
    const prefix = `${escaped}%`;
    const contains = `%${escaped}%`;

    return this.prisma.$queryRaw<SearchRow[]>`
      SELECT symbol, name, exchange, type::text AS type, currency, mic_code AS "micCode"
      FROM instruments
      WHERE is_active
        AND (
          symbol ILIKE ${prefix}
          OR name ILIKE ${contains}
          OR symbol % ${query}::text
          OR name % ${query}::text
        )
      ORDER BY
        (symbol = upper(${query}::text)) DESC,
        (symbol ILIKE ${prefix}) DESC,
        (
          is_tracked
          AND (name ILIKE ${contains} OR symbol % ${query}::text OR name % ${query}::text)
        ) DESC,
        GREATEST(similarity(symbol, ${query}::text), similarity(name, ${query}::text)) DESC,
        symbol ASC
      LIMIT ${limit}
    `;
  }

  /**
   * Devuelve las ÚLTIMAS `limit` velas del rango, en orden ascendente, con `time` en segundos
   * Unix. Un rango `from`/`to` se refiere al INICIO de la vela.
   */
  async findCandles(params: FindCandlesParams): Promise<Candle[]> {
    const rows =
      params.plan.kind === 'direct'
        ? await this.queryStoredCandles(params, params.plan)
        : await this.queryBucketedCandles(params, params.plan);

    return rows.map((row) => ({
      time: toUnixSeconds(row.time),
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      volume: row.volume,
    }));
  }

  /** Velas guardadas tal cual (`1m` y `1d`; la `1d` con la provisional si el plan la pide). */
  private queryStoredCandles(
    { instrumentId, from, to, limit }: FindCandlesParams,
    plan: Extract<CandlePlan, { kind: 'direct' }>,
  ): Promise<CandleRow[]> {
    const fromFilter = from
      ? Prisma.sql`AND time >= ${from.toISOString()}::timestamptz`
      : Prisma.empty;
    const toFilter = to ? Prisma.sql`AND time <= ${to.toISOString()}::timestamptz` : Prisma.empty;

    return this.prisma.$queryRaw<CandleRow[]>`
      SELECT start AS time, open, high, low, close, volume
      FROM (
        SELECT time AS start, open, high, low, close, volume
        FROM ${sourceOf(plan, instrumentId)}
        WHERE instrument_id = ${instrumentId} ${fromFilter} ${toFilter}
        ORDER BY time DESC
        LIMIT ${limit}
      ) AS last_candles
      ORDER BY start ASC
    `;
  }

  /**
   * Velas calculadas al consultar con `time_bucket` (variante con zona horaria y origen).
   *
   * Para que los buckets de los extremos del rango estén COMPLETOS (y no recortados por
   * `from`/`to`), la tabla de origen se lee desde el inicio del bucket de `from` hasta el final
   * del bucket de `to`, y después se filtra por el inicio del bucket.
   */
  private queryBucketedCandles(
    { instrumentId, from, to, limit }: FindCandlesParams,
    plan: Extract<CandlePlan, { kind: 'bucket' }>,
  ): Promise<CandleRow[]> {
    const { width, timezone, origin } = plan;
    const bucketOf = (instant: Prisma.Sql): Prisma.Sql =>
      Prisma.sql`time_bucket(${width}::interval, ${instant}, ${timezone}::text, ${origin}::timestamptz)`;

    const fromIso = from?.toISOString();
    const toIso = to?.toISOString();
    // Inicio del bucket que contiene a `from`.
    const sourceFrom = fromIso
      ? Prisma.sql`AND time >= ${bucketOf(Prisma.sql`${fromIso}::timestamptz`)}`
      : Prisma.empty;
    // Final (exclusivo) del bucket que contiene a `to`. La suma se hace en UTC: `timestamptz +
    // interval '1 month'` usaría la zona horaria de la sesión de PostgreSQL.
    const sourceTo = toIso
      ? Prisma.sql`AND time < ((${bucketOf(Prisma.sql`${toIso}::timestamptz`)} AT TIME ZONE 'UTC') + ${width}::interval) AT TIME ZONE 'UTC'`
      : Prisma.empty;
    const bucketFrom = fromIso ? Prisma.sql`AND bucket >= ${fromIso}::timestamptz` : Prisma.empty;
    const bucketTo = toIso ? Prisma.sql`AND bucket <= ${toIso}::timestamptz` : Prisma.empty;

    return this.prisma.$queryRaw<CandleRow[]>`
      WITH buckets AS (
        SELECT
          ${bucketOf(Prisma.sql`time`)} AS bucket,
          first(open, time) AS open,
          max(high) AS high,
          min(low) AS low,
          last(close, time) AS close,
          sum(volume) AS volume
        FROM ${sourceOf(plan, instrumentId)}
        WHERE instrument_id = ${instrumentId} ${sourceFrom} ${sourceTo}
        GROUP BY 1
      ),
      last_buckets AS (
        SELECT bucket, open, high, low, close, volume
        FROM buckets
        WHERE TRUE ${bucketFrom} ${bucketTo}
        ORDER BY bucket DESC
        LIMIT ${limit}
      )
      SELECT bucket AS time, open, high, low, close, volume
      FROM last_buckets
      ORDER BY bucket ASC
    `;
  }
}
