import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  SUPPORTED_HOLDING_CURRENCIES,
  TRANSACTIONS_DEFAULT_LIMIT,
  isHoldable,
  type PortfolioTransaction,
  type TransactionsResponse,
} from '@invertir/shared';

import { decodeCursor, encodeCursor } from '../common/cursor';
import { isIsoDate } from '../common/dates';
import { TrackingRedisService } from '../tracking/tracking-redis.service';
import type { TransactionsQueryDto } from './dto/transactions-query.dto';
import { ledgerFailureException, type LedgerAction } from './ledger-messages';
import { findLedgerFailure } from './ledger-rules';
import type { LedgerRow, TransactionWrite } from './ledger.types';
import type { TradableInstrument } from './portfolio.types';
import type { TransactionData } from './transaction-input';
import { toPortfolioTransaction } from './transactions.mapper';
import { LockedLedger, TransactionsRepository, toLedgerRow } from './transactions.repository';

/** Mensaje del 400 al operar con algo que no es una acción, un ETF ni cripto. */
export const NOT_HOLDABLE_ERROR = 'Solo se pueden registrar operaciones de acciones, ETF y cripto';

/** Mensaje del 400 con un cursor que no es uno de los que da la API. */
export const INVALID_CURSOR_ERROR = 'cursor no es válido: usa el nextCursor de la página anterior';

/** Mensaje del 400 al operar con un instrumento cotizado en una divisa que no se sabe convertir. */
export function unsupportedCurrencyError(symbol: string, currency: string): string {
  return `${symbol} cotiza en ${currency}, una divisa que todavía no se admite en el portafolio (se admiten ${SUPPORTED_HOLDING_CURRENCIES.join(', ')})`;
}

/** El cursor de las operaciones: la fecha y el `id` de la última de la página. */
interface TransactionCursor {
  d: string;
  i: number;
}

function isTransactionCursor(value: unknown): value is TransactionCursor {
  if (typeof value !== 'object' || value === null) return false;
  const { d, i } = value as { d?: unknown; i?: unknown };
  return isIsoDate(d) && typeof i === 'number' && Number.isSafeInteger(i) && i > 0;
}

@Injectable()
export class TransactionsService {
  constructor(
    private readonly repository: TransactionsRepository,
    private readonly tracking: TrackingRedisService,
  ) {}

  /**
   * Una página de operaciones, de la más reciente a la más antigua (el mismo día, por `id`
   * descendente: el orden es total, así que la paginación es estable aunque haya varias operaciones
   * el mismo día).
   *
   * @throws {BadRequestException} Si el cursor no es uno de los que da la API.
   */
  async list(query: TransactionsQueryDto): Promise<TransactionsResponse> {
    const limit = query.limit ?? TRANSACTIONS_DEFAULT_LIMIT;
    let before: { date: string; id: number } | undefined;
    if (query.cursor !== undefined) {
      const decoded = decodeCursor(query.cursor, isTransactionCursor);
      if (decoded === null) throw new BadRequestException(INVALID_CURSOR_ERROR);
      before = { date: decoded.d, id: decoded.i };
    }

    const records = await this.repository.list({
      symbol: query.symbol,
      type: query.type,
      from: query.from,
      to: query.to,
      before,
      take: limit + 1,
    });
    const page = records.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor =
      records.length > limit && last !== undefined
        ? encodeCursor({ d: last.tradeDate.toISOString().slice(0, 10), i: last.id })
        : null;
    return { items: page.map(toPortfolioTransaction), nextCursor };
  }

  /**
   * Registra una operación.
   *
   * Se valida el libro entero en orden cronológico dentro de una transacción con lock: dos peticiones
   * simultáneas no pueden vender las mismas unidades dos veces.
   *
   * @throws {NotFoundException} Si el instrumento no existe.
   * @throws {BadRequestException} Si no es una acción, un ETF ni cripto, o cotiza en una divisa no admitida.
   * @throws {ConflictException} Si el libro resultante no es válido (`insufficient_quantity`,
   * `dividend_without_position` o `max_open_positions`).
   */
  async create(data: TransactionData): Promise<PortfolioTransaction> {
    const instrument = await this.requireTradable(data.symbol);
    const write = toWrite(instrument, data);

    const created = await this.repository.locked(async (ledger) => {
      const before = await ledger.rows();
      const record = await ledger.create(write);
      await assertValidLedger(ledger, {
        before,
        after: [...before, toLedgerRow(record)],
        affectedInstrumentIds: [instrument.id],
        action: 'create',
        transactionId: record.id,
      });
      return record;
    });

    await this.tracking.publish('portfolio');
    return toPortfolioTransaction(created);
  }

  /**
   * Reemplaza una operación (se puede cambiar hasta el símbolo). Se valida el libro como al crear,
   * para el instrumento viejo y para el nuevo.
   *
   * @throws {NotFoundException} Si la operación o el instrumento no existen.
   * @throws {BadRequestException} Si el instrumento no es una acción, un ETF ni cripto, o cotiza en una divisa no admitida.
   * @throws {ConflictException} Si el libro resultante no es válido.
   */
  async update(id: number, data: TransactionData): Promise<PortfolioTransaction> {
    const instrument = await this.requireTradable(data.symbol);
    const write = toWrite(instrument, data);

    const updated = await this.repository.locked(async (ledger) => {
      const existing = await ledger.find(id);
      if (existing === null) throw new NotFoundException(noTransaction(id));
      const before = await ledger.rows();
      const record = await ledger.update(id, write);
      await assertValidLedger(ledger, {
        before,
        after: before.map((row) => (row.id === id ? toLedgerRow(record) : row)),
        // Con cambio de símbolo, el instrumento viejo pierde la operación y el nuevo la gana.
        affectedInstrumentIds: [existing.instrumentId, instrument.id],
        action: 'update',
        transactionId: id,
      });
      return record;
    });

    await this.tracking.publish('portfolio');
    return toPortfolioTransaction(updated);
  }

  /**
   * Borra una operación, si el libro resultante sigue siendo válido (por ejemplo, no se puede borrar
   * una compra que una venta posterior necesita).
   *
   * @throws {NotFoundException} Si no existe.
   * @throws {ConflictException} Si el libro resultante no es válido.
   */
  async remove(id: number): Promise<void> {
    await this.repository.locked(async (ledger) => {
      const existing = await ledger.find(id);
      if (existing === null) throw new NotFoundException(noTransaction(id));
      const before = await ledger.rows();
      await assertValidLedger(ledger, {
        before,
        after: before.filter((row) => row.id !== id),
        affectedInstrumentIds: [existing.instrumentId],
        action: 'delete',
        transactionId: id,
      });
      await ledger.remove(id);
    });

    await this.tracking.publish('portfolio');
  }

  private async requireTradable(symbol: string): Promise<TradableInstrument> {
    const instrument = await this.repository.findInstrument(symbol);
    if (instrument === null) {
      throw new NotFoundException(`No existe el instrumento ${symbol}`);
    }
    if (!isHoldable(instrument.type)) {
      throw new BadRequestException(NOT_HOLDABLE_ERROR);
    }
    if (!(SUPPORTED_HOLDING_CURRENCIES as readonly string[]).includes(instrument.currency)) {
      throw new BadRequestException(
        unsupportedCurrencyError(instrument.symbol, instrument.currency),
      );
    }
    return instrument;
  }
}

/** Un cambio del libro con lo que hace falta para redactar el error. */
interface LedgerCheck {
  before: readonly LedgerRow[];
  after: readonly LedgerRow[];
  affectedInstrumentIds: readonly number[];
  action: LedgerAction;
  /** La operación que se crea, edita o borra. */
  transactionId: number;
}

/**
 * Comprueba que el libro resultante es válido y, si no, lanza el 409 (la transacción de la BD se
 * deshace). El símbolo del mensaje es el del instrumento donde está el problema.
 */
async function assertValidLedger(ledger: LockedLedger, check: LedgerCheck): Promise<void> {
  const failure = findLedgerFailure(check);
  if (failure === null) return;
  const instrumentId = failure.code === 'max_open_positions' ? undefined : failure.instrumentId;
  const symbols = await ledger.symbols(instrumentId === undefined ? [] : [instrumentId]);
  const symbol = instrumentId === undefined ? '' : (symbols.get(instrumentId) ?? '');
  throw ledgerFailureException(failure, {
    action: check.action,
    transactionId: check.transactionId,
    symbol,
  });
}

/** Mensaje del 404 de una operación que no existe. */
export function noTransaction(id: number): string {
  return `No existe la operación ${id}`;
}

/** Lo que se guarda de una operación validada. */
function toWrite(instrument: TradableInstrument, data: TransactionData): TransactionWrite {
  return {
    instrumentId: instrument.id,
    type: data.type,
    date: data.date,
    quantity: data.quantity,
    price: data.price,
    amount: data.amount,
    fee: data.fee,
    splitFrom: data.splitFrom,
    splitTo: data.splitTo,
    fxRate: data.fxRate,
    note: data.note,
  };
}
