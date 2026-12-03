import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { overviewQuery } from '../markets/overview.query';
import { toOverviewRow } from '../markets/markets.repository';
import { PrismaService } from '../prisma/prisma.service';
import type {
  AddOutcome,
  FavoriteRow,
  FavoriteSqlRow,
  InstrumentLookup,
  ReorderResult,
} from './favorites.types';
import { validateReorder } from './reorder';

/**
 * Clave del lock de aviso (`pg_advisory_xact_lock`) que serializa TODAS las escrituras de la lista
 * de favoritos (añadir, quitar y reordenar). Es un número arbitrario, propio de esta tabla.
 */
export const FAVORITES_LOCK_KEY = 7_301_001;

/** Opciones de las transacciones: con muchas escrituras simultáneas hacen cola por el lock. */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 10_000 } as const;

/** Columnas y unión que añaden la posición y la fecha de cada favorito a la consulta común. */
const FAVORITE_COLUMNS = Prisma.sql`f.position, f.created_at AS "addedAt",`;
const FAVORITE_JOIN = Prisma.sql`JOIN favorites f ON f.instrument_id = i.id`;
const FAVORITE_ORDER = Prisma.sql`f.position, f.created_at, i.id`;

/** Convierte una fila de la consulta en un {@link FavoriteRow}. */
export function toFavoriteRow(row: FavoriteSqlRow): FavoriteRow {
  return { ...toOverviewRow(row), position: row.position, addedAt: row.addedAt };
}

/**
 * Acceso a la tabla `favorites`.
 *
 * Concurrencia: cada escritura es una transacción que empieza tomando un lock de aviso de
 * PostgreSQL (`pg_advisory_xact_lock`). Las demás esperan su turno, así que dos peticiones nunca
 * ven el mismo recuento ni calculan la misma posición, sin reintentos y sin bloquear las lecturas.
 * El lock se libera solo al confirmar o deshacer la transacción.
 */
@Injectable()
export class FavoritesRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Favoritos con su cotización y sus cierres, por posición (misma consulta que la portada). */
  async list(): Promise<FavoriteRow[]> {
    const rows = await this.prisma.$queryRaw<FavoriteSqlRow[]>(
      overviewQuery({
        extraColumns: FAVORITE_COLUMNS,
        extraJoins: FAVORITE_JOIN,
        where: Prisma.sql`TRUE`,
        orderBy: FAVORITE_ORDER,
      }),
    );
    return rows.map(toFavoriteRow);
  }

  /** Un favorito concreto (con su cotización y sus cierres), o `null` si ya no lo es. */
  async findFavorite(instrumentId: number): Promise<FavoriteRow | null> {
    const rows = await this.prisma.$queryRaw<FavoriteSqlRow[]>(
      overviewQuery({
        extraColumns: FAVORITE_COLUMNS,
        extraJoins: FAVORITE_JOIN,
        where: Prisma.sql`i.id = ${instrumentId}`,
        orderBy: FAVORITE_ORDER,
      }),
    );
    const [row] = rows;
    return row ? toFavoriteRow(row) : null;
  }

  /** Datos del instrumento para validar si se puede marcar, o `null` si no existe. */
  findInstrument(symbol: string): Promise<InstrumentLookup | null> {
    return this.prisma.instrument.findUnique({
      where: { symbol },
      select: { id: true, symbol: true, type: true, isActive: true },
    });
  }

  /**
   * Añade un favorito al final de la lista (`posición = máxima + 1`, empezando en 0), dentro del
   * lock. Si ya estaba no hace nada; si ya hay `max` favoritos no añade ninguno.
   */
  add(instrumentId: number, max: number): Promise<AddOutcome> {
    return this.locked(async (tx) => {
      const existing = await tx.favorite.findUnique({ where: { instrumentId } });
      if (existing) return 'exists';

      const [totals] = await tx.$queryRaw<{ total: number; next: number }[]>`
        SELECT count(*)::int AS total, COALESCE(max(position) + 1, 0)::int AS next FROM favorites
      `;
      if ((totals?.total ?? 0) >= max) return 'limit';

      await tx.favorite.create({ data: { instrumentId, position: totals?.next ?? 0 } });
      return 'added';
    });
  }

  /**
   * Quita un favorito y recompacta las posiciones (0, 1, 2...), dentro del lock. Devuelve `false`
   * si no era favorito (no hace nada).
   */
  remove(symbol: string): Promise<boolean> {
    return this.locked(async (tx) => {
      const deleted = await tx.$executeRaw`
        DELETE FROM favorites WHERE instrument_id = (SELECT id FROM instruments WHERE symbol = ${symbol})
      `;
      if (deleted === 0) return false;

      await tx.$executeRaw`
        UPDATE favorites f
        SET position = ranked.position
        FROM (
          SELECT instrument_id,
                 (row_number() OVER (ORDER BY position, created_at, instrument_id) - 1)::int AS position
          FROM favorites
        ) AS ranked
        WHERE ranked.instrument_id = f.instrument_id AND f.position <> ranked.position
      `;
      return true;
    });
  }

  /**
   * Reordena los favoritos, dentro del lock: `symbols` debe ser una permutación exacta de los
   * actuales (se comprueba DENTRO de la transacción, contra la lista real en ese momento). Las
   * posiciones se actualizan en una sola sentencia.
   */
  reorder(symbols: readonly string[]): Promise<ReorderResult> {
    return this.locked(async (tx): Promise<ReorderResult> => {
      const current = await tx.$queryRaw<{ id: number; symbol: string }[]>`
        SELECT f.instrument_id AS id, i.symbol
        FROM favorites f JOIN instruments i ON i.id = f.instrument_id
        ORDER BY f.position, f.created_at, f.instrument_id
      `;
      const problem = validateReorder(
        current.map((favorite) => favorite.symbol),
        symbols,
      );
      if (problem !== null) return { ok: false, message: problem };

      const changed = symbols.some((symbol, index) => current[index]?.symbol !== symbol);
      if (changed) {
        const idOf = new Map(current.map((favorite) => [favorite.symbol, favorite.id]));
        const values = symbols.map(
          (symbol, position) => Prisma.sql`(${idOf.get(symbol) as number}::int, ${position}::int)`,
        );
        await tx.$executeRaw`
          UPDATE favorites f
          SET position = v.position
          FROM (VALUES ${Prisma.join(values)}) AS v(instrument_id, position)
          WHERE f.instrument_id = v.instrument_id
        `;
      }
      return { ok: true, changed };
    });
  }

  /** Ejecuta `work` en una transacción que ya tiene el lock de las escrituras de favoritos. */
  private locked<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      // `$executeRaw` y no `$queryRaw`: `pg_advisory_xact_lock` devuelve `void`, que Prisma no sabe leer.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${FAVORITES_LOCK_KEY}::bigint)`;
      return work(tx);
    }, TRANSACTION_OPTIONS);
  }
}
