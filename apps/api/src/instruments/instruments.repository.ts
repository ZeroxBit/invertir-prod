import { Injectable } from '@nestjs/common';
import { toUnixSeconds, type Candle } from '@invertir/shared';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import type { CandleSource } from './candle-plan';
import {
  INSTRUMENT_SELECT,
  type FindCandlesParams,
  type InstrumentRecord,
  type SearchRow,
} from './instruments.types';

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
        ? await this.queryStoredCandles(params, params.plan.source)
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

  /** Velas guardadas tal cual (`1m` y `1d`). */
  private queryStoredCandles(
    { instrumentId, from, to, limit }: FindCandlesParams,
    source: CandleSource,
  ): Promise<CandleRow[]> {
    const fromFilter = from
      ? Prisma.sql`AND time >= ${from.toISOString()}::timestamptz`
      : Prisma.empty;
    const toFilter = to ? Prisma.sql`AND time <= ${to.toISOString()}::timestamptz` : Prisma.empty;

    return this.prisma.$queryRaw<CandleRow[]>`
      SELECT start AS time, open, high, low, close, volume
      FROM (
        SELECT time AS start, open, high, low, close, volume
        FROM ${SOURCE_TABLES[source]}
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
    plan: Extract<FindCandlesParams['plan'], { kind: 'bucket' }>,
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
        FROM ${SOURCE_TABLES[plan.source]}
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
