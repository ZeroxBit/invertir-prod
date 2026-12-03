import { Prisma } from '@prisma/client';
import { SPARKLINE_SESSIONS } from '@invertir/shared';

/** Partes que cambian entre las consultas que devuelven instrumentos con su cotización y sparkline. */
export interface OverviewQueryParts {
  /** Columnas extra del `SELECT`, cada una seguida de coma (`f.position, f.created_at AS "addedAt",`). */
  extraColumns?: Prisma.Sql;
  /** Uniones extra (`JOIN favorites f ON ...`). Los alias `i`, `q` y `s` están reservados. */
  extraJoins?: Prisma.Sql;
  /** Condición del `WHERE` (sin la palabra `WHERE`). */
  where: Prisma.Sql;
  /** Orden (sin las palabras `ORDER BY`). */
  orderBy: Prisma.Sql;
}

/**
 * Consulta común de la portada y de los favoritos: instrumentos con su última cotización y sus
 * últimos {@link SPARKLINE_SESSIONS} cierres diarios, todo en UNA consulta: la cotización con un
 * `LEFT JOIN` y los cierres con un `LEFT JOIN LATERAL` que lee, por instrumento, solo las últimas
 * velas por la clave primaria `(instrument_id, time)` (sin una consulta por instrumento).
 *
 * Las filas tienen la forma de `OverviewSqlRow` (más las columnas extra). Todos los valores van
 * como parámetros de `Prisma.sql`; quien llama pasa fragmentos ya parametrizados.
 */
export function overviewQuery({
  extraColumns = Prisma.empty,
  extraJoins = Prisma.empty,
  where,
  orderBy,
}: OverviewQueryParts): Prisma.Sql {
  return Prisma.sql`
    SELECT
      i.symbol, i.name, i.exchange, i.type::text AS type, i.currency, i.mic_code AS "micCode",
      q.price, q.change, q.change_percent AS "changePercent", q.volume,
      q.previous_close AS "previousClose", q.day_high AS "dayHigh", q.day_low AS "dayLow",
      q.quoted_at AS "quotedAt",
      ${extraColumns}
      s.closes
    FROM instruments i
    ${extraJoins}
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
    WHERE ${where}
    ORDER BY ${orderBy}
  `;
}
