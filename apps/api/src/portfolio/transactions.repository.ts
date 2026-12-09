import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { dateOnly, formatDateOnly } from '../common/dates';
import { decimalToText, decimalToTextOrNull } from '../common/decimal-text';
import { INSTRUMENT_SUMMARY_SELECT } from '../instruments/instruments.types';
import { PrismaService } from '../prisma/prisma.service';
import type { LedgerRow, TransactionWrite } from './ledger.types';
import {
  TRANSACTION_SELECT,
  type TradableInstrument,
  type TransactionFilter,
  type TransactionRecord,
} from './portfolio.types';

/**
 * Clave del lock de aviso (`pg_advisory_xact_lock`) que serializa TODAS las escrituras del libro de
 * operaciones (crear, editar y borrar). Es un número arbitrario, propio de esta tabla.
 */
export const PORTFOLIO_LOCK_KEY = 7_301_002;

/** Opciones de las transacciones: con muchas escrituras simultáneas hacen cola por el lock. */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 10_000 } as const;

/** Columnas de una operación que lee {@link toLedgerRow}: lo que necesita el libro, sin las notas ni las fechas de registro. */
export const LEDGER_ROW_SELECT = {
  id: true,
  instrumentId: true,
  type: true,
  tradeDate: true,
  quantity: true,
  price: true,
  amount: true,
  fee: true,
  splitFrom: true,
  splitTo: true,
  fxRate: true,
} as const satisfies Prisma.TransactionSelect;

/** Convierte una operación de la BD en la fila que lee la validación cronológica. */
export function toLedgerRow(record: {
  id: number;
  instrumentId: number;
  type: LedgerRow['type'];
  tradeDate: Date;
  quantity: Prisma.Decimal | null;
  price: Prisma.Decimal | null;
  amount: Prisma.Decimal | null;
  fee: Prisma.Decimal;
  splitFrom: number | null;
  splitTo: number | null;
  fxRate: Prisma.Decimal | null;
}): LedgerRow {
  return {
    id: record.id,
    instrumentId: record.instrumentId,
    type: record.type,
    date: formatDateOnly(record.tradeDate),
    quantity: decimalToTextOrNull(record.quantity),
    price: decimalToTextOrNull(record.price),
    amount: decimalToTextOrNull(record.amount),
    fee: decimalToText(record.fee),
    splitFrom: record.splitFrom,
    splitTo: record.splitTo,
    fxRate: decimalToTextOrNull(record.fxRate),
  };
}

/** Los datos de una escritura como los espera Prisma. */
function toPrismaData(write: TransactionWrite) {
  return {
    instrumentId: write.instrumentId,
    type: write.type,
    tradeDate: dateOnly(write.date),
    quantity: write.quantity,
    price: write.price,
    amount: write.amount,
    fee: write.fee,
    splitFrom: write.splitFrom,
    splitTo: write.splitTo,
    fxRate: write.fxRate,
    note: write.note,
  };
}

/**
 * Lo que se puede hacer con el libro de operaciones DENTRO del lock: leerlo entero y escribir. Solo
 * existe mientras dura la transacción de {@link TransactionsRepository.locked}.
 */
export class LockedLedger {
  constructor(private readonly tx: Prisma.TransactionClient) {}

  /** Todas las operaciones del libro, en cualquier orden (la validación las ordena). */
  async rows(): Promise<LedgerRow[]> {
    const records = await this.tx.transaction.findMany({
      select: LEDGER_ROW_SELECT,
    });
    return records.map(toLedgerRow);
  }

  /** La operación con su instrumento, o `null` si no existe. */
  find(id: number): Promise<TransactionRecord | null> {
    return this.tx.transaction.findUnique({ where: { id }, select: TRANSACTION_SELECT });
  }

  /** Símbolos de los instrumentos indicados, por `id`. */
  async symbols(instrumentIds: readonly number[]): Promise<Map<number, string>> {
    const instruments = await this.tx.instrument.findMany({
      where: { id: { in: [...instrumentIds] } },
      select: { id: true, symbol: true },
    });
    return new Map(instruments.map((instrument) => [instrument.id, instrument.symbol]));
  }

  create(write: TransactionWrite): Promise<TransactionRecord> {
    return this.tx.transaction.create({ data: toPrismaData(write), select: TRANSACTION_SELECT });
  }

  update(id: number, write: TransactionWrite): Promise<TransactionRecord> {
    return this.tx.transaction.update({
      where: { id },
      data: toPrismaData(write),
      select: TRANSACTION_SELECT,
    });
  }

  async remove(id: number): Promise<void> {
    await this.tx.transaction.delete({ where: { id } });
  }
}

/**
 * Acceso a la tabla `transactions`.
 *
 * Concurrencia: cada escritura es una transacción que empieza tomando un lock de aviso de
 * PostgreSQL (`pg_advisory_xact_lock`). Las demás esperan su turno, así que dos peticiones nunca
 * validan contra el mismo libro "viejo" (dos ventas simultáneas de las mismas acciones). El lock se
 * libera solo al confirmar o deshacer la transacción, y no bloquea las lecturas.
 */
@Injectable()
export class TransactionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Datos del instrumento para decidir si se puede operar con él, o `null` si no existe. */
  findInstrument(symbol: string): Promise<TradableInstrument | null> {
    return this.prisma.instrument.findUnique({
      where: { symbol },
      select: { ...INSTRUMENT_SUMMARY_SELECT, isActive: true },
    });
  }

  /** La operación con su instrumento, o `null` si no existe. */
  findById(id: number): Promise<TransactionRecord | null> {
    return this.prisma.transaction.findUnique({ where: { id }, select: TRANSACTION_SELECT });
  }

  /**
   * Operaciones de la más reciente a la más antigua: por fecha descendente y, el mismo día, por `id`
   * descendente (el orden total que hace estable la paginación por cursor).
   */
  list(filter: TransactionFilter): Promise<TransactionRecord[]> {
    const and: Prisma.TransactionWhereInput[] = [];
    if (filter.symbol !== undefined) and.push({ instrument: { symbol: filter.symbol } });
    if (filter.type !== undefined) and.push({ type: filter.type });
    if (filter.from !== undefined) and.push({ tradeDate: { gte: dateOnly(filter.from) } });
    if (filter.to !== undefined) and.push({ tradeDate: { lte: dateOnly(filter.to) } });
    if (filter.before !== undefined) {
      const date = dateOnly(filter.before.date);
      and.push({
        OR: [{ tradeDate: { lt: date } }, { tradeDate: date, id: { lt: filter.before.id } }],
      });
    }
    return this.prisma.transaction.findMany({
      where: { AND: and },
      orderBy: [{ tradeDate: 'desc' }, { id: 'desc' }],
      take: filter.take,
      select: TRANSACTION_SELECT,
    });
  }

  /** Ejecuta `work` en una transacción que ya tiene el lock de las escrituras del libro. */
  locked<T>(work: (ledger: LockedLedger) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      // `$executeRaw` y no `$queryRaw`: `pg_advisory_xact_lock` devuelve `void`, que Prisma no sabe leer.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${PORTFOLIO_LOCK_KEY}::bigint)`;
      return work(new LockedLedger(tx));
    }, TRANSACTION_OPTIONS);
  }
}
