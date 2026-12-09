import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import type { SavedScreenChanges, SavedScreenData } from './saved-screen-input';

/**
 * Clave del lock de aviso (`pg_advisory_xact_lock`) que serializa las escrituras de los filtros
 * guardados (crear y cambiar), para que el tope y el nombre repetido se comprueben sin carreras.
 */
export const SAVED_SCREENS_LOCK_KEY = 7_301_004;

/** Opciones de las transacciones: con muchas escrituras simultáneas hacen cola por el lock. */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 10_000 } as const;

const SELECT = { id: true, name: true, params: true, createdAt: true, updatedAt: true } as const;

/** Un filtro guardado como lo lee la BD. */
export interface SavedScreenRecord {
  id: number;
  name: string;
  params: string;
  createdAt: Date;
  updatedAt: Date;
}

export type CreateOutcome =
  { kind: 'created'; record: SavedScreenRecord } | { kind: 'limit' } | { kind: 'duplicate' };

export type UpdateOutcome =
  { kind: 'updated'; record: SavedScreenRecord } | { kind: 'not_found' } | { kind: 'duplicate' };

/** `true` si el error es la violación de un índice único (el del nombre sin distinguir mayúsculas). */
function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Acceso a la tabla `saved_screens`. Las escrituras que dependen de otras filas (el tope y el
 * nombre repetido) corren en una transacción con un lock de aviso, como los favoritos; el índice
 * único `lower(name)` de la BD es la última barrera.
 */
@Injectable()
export class SavedScreensRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Todos los filtros guardados, sin orden definido. */
  list(): Promise<SavedScreenRecord[]> {
    return this.prisma.savedScreen.findMany({ select: SELECT });
  }

  /** Guarda un filtro nuevo si hay sitio (`max`) y no hay otro con el mismo nombre (sin distinguir mayúsculas). */
  async create(data: SavedScreenData, max: number): Promise<CreateOutcome> {
    try {
      return await this.locked(async (tx): Promise<CreateOutcome> => {
        if ((await tx.savedScreen.count()) >= max) return { kind: 'limit' };
        if (await this.nameTaken(tx, data.name, null)) return { kind: 'duplicate' };
        return { kind: 'created', record: await tx.savedScreen.create({ data, select: SELECT }) };
      });
    } catch (error) {
      if (isUniqueViolation(error)) return { kind: 'duplicate' };
      throw error;
    }
  }

  /** Cambia el nombre y/o los parámetros de un filtro. El propio nombre no cuenta como repetido. */
  async update(id: number, changes: SavedScreenChanges): Promise<UpdateOutcome> {
    try {
      return await this.locked(async (tx): Promise<UpdateOutcome> => {
        if ((await tx.savedScreen.findUnique({ where: { id }, select: { id: true } })) === null) {
          return { kind: 'not_found' };
        }
        if (changes.name !== undefined && (await this.nameTaken(tx, changes.name, id))) {
          return { kind: 'duplicate' };
        }
        return {
          kind: 'updated',
          record: await tx.savedScreen.update({ where: { id }, data: changes, select: SELECT }),
        };
      });
    } catch (error) {
      if (isUniqueViolation(error)) return { kind: 'duplicate' };
      throw error;
    }
  }

  /** Borra un filtro. Devuelve `false` si no existía. */
  async remove(id: number): Promise<boolean> {
    const { count } = await this.prisma.savedScreen.deleteMany({ where: { id } });
    return count > 0;
  }

  /** `true` si otro filtro (distinto de `exceptId`) tiene ese nombre, sin distinguir mayúsculas. */
  private async nameTaken(
    tx: Prisma.TransactionClient,
    name: string,
    exceptId: number | null,
  ): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: number }[]>`
      SELECT id FROM saved_screens
      WHERE lower(name) = lower(${name}) AND id IS DISTINCT FROM ${exceptId}::int
      LIMIT 1
    `;
    return rows.length > 0;
  }

  private locked<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      // `$executeRaw` y no `$queryRaw`: `pg_advisory_xact_lock` devuelve `void`, que Prisma no sabe leer.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${SAVED_SCREENS_LOCK_KEY}::bigint)`;
      return work(tx);
    }, TRANSACTION_OPTIONS);
  }
}
