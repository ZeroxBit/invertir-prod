import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TRANSACTIONS_DEFAULT_LIMIT, isInsufficientQuantityError } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeCursor } from '../common/cursor';
import type { TrackingRedisService } from '../tracking/tracking-redis.service';
import type { LedgerRow } from './ledger.types';
import type { TradableInstrument, TransactionRecord } from './portfolio.types';
import type { TransactionData } from './transaction-input';
import {
  INVALID_CURSOR_ERROR,
  NOT_HOLDABLE_ERROR,
  TransactionsService,
  noTransaction,
  unsupportedCurrencyError,
} from './transactions.service';
import type { LockedLedger, TransactionsRepository } from './transactions.repository';

const instrument = (
  symbol: string,
  overrides: Partial<TradableInstrument> = {},
): TradableInstrument => ({
  id: symbol === 'AAPL' ? 1 : 2,
  symbol,
  name: `${symbol} Inc.`,
  exchange: 'NASDAQ',
  micCode: 'XNGS',
  type: 'stock',
  currency: 'USD',
  isActive: true,
  ...overrides,
});

const data = (overrides: Partial<TransactionData> = {}): TransactionData => ({
  symbol: 'AAPL',
  type: 'buy',
  date: '2026-03-02',
  quantity: '10',
  price: '150',
  amount: null,
  fee: '0',
  splitFrom: null,
  splitTo: null,
  fxRate: null,
  note: null,
  ...overrides,
});

const row = (overrides: Partial<LedgerRow> & Pick<LedgerRow, 'id' | 'type'>): LedgerRow => ({
  instrumentId: 1,
  date: '2026-03-01',
  quantity: null,
  price: null,
  amount: null,
  fee: '0',
  splitFrom: null,
  splitTo: null,
  fxRate: null,
  ...overrides,
});

/** El registro que devolvería la base de datos al guardar `row`. */
function recordOf(source: LedgerRow, symbol = 'AAPL'): TransactionRecord {
  return {
    id: source.id,
    instrumentId: source.instrumentId,
    type: source.type,
    tradeDate: new Date(`${source.date}T00:00:00.000Z`),
    quantity: source.quantity === null ? null : new Prisma.Decimal(source.quantity),
    price: source.price === null ? null : new Prisma.Decimal(source.price),
    amount: source.amount === null ? null : new Prisma.Decimal(source.amount),
    fee: new Prisma.Decimal(source.fee),
    splitFrom: source.splitFrom,
    splitTo: source.splitTo,
    fxRate: source.fxRate === null ? null : new Prisma.Decimal(source.fxRate),
    note: null,
    createdAt: new Date('2026-04-01T12:00:00.000Z'),
    updatedAt: new Date('2026-04-01T12:00:00.000Z'),
    instrument: instrument(symbol),
  };
}

describe('TransactionsService', () => {
  const findInstrument = vi.fn<TransactionsRepository['findInstrument']>();
  const list = vi.fn<TransactionsRepository['list']>();
  const publish = vi.fn<TrackingRedisService['publish']>();
  // Lo que hay "en la base de datos" dentro del lock.
  const ledger = {
    rows: vi.fn<LockedLedger['rows']>(),
    find: vi.fn<LockedLedger['find']>(),
    symbols: vi.fn<LockedLedger['symbols']>(),
    create: vi.fn<LockedLedger['create']>(),
    update: vi.fn<LockedLedger['update']>(),
    remove: vi.fn<LockedLedger['remove']>(),
  };
  const locked = vi.fn(async <T>(work: (ledger: LockedLedger) => Promise<T>) =>
    work(ledger as unknown as LockedLedger),
  );
  let service: TransactionsService;

  beforeEach(() => {
    for (const mock of [findInstrument, list, publish, locked, ...Object.values(ledger)]) {
      mock.mockReset();
    }
    findInstrument.mockImplementation((symbol) => Promise.resolve(instrument(symbol)));
    list.mockResolvedValue([]);
    publish.mockResolvedValue(true);
    locked.mockImplementation(async (work) => work(ledger as unknown as LockedLedger));
    ledger.rows.mockResolvedValue([]);
    ledger.symbols.mockImplementation((ids) =>
      Promise.resolve(new Map(ids.map((id) => [id, id === 1 ? 'AAPL' : 'MSFT']))),
    );
    ledger.create.mockImplementation((write) =>
      Promise.resolve(recordOf({ ...write, id: 100, quantity: write.quantity, date: write.date })),
    );
    ledger.update.mockImplementation((id, write) =>
      Promise.resolve(recordOf({ ...write, id }, write.instrumentId === 1 ? 'AAPL' : 'MSFT')),
    );
    service = new TransactionsService(
      { findInstrument, list, locked } as unknown as TransactionsRepository,
      { publish } as unknown as TrackingRedisService,
    );
  });

  describe('create', () => {
    it('guarda dentro del lock, devuelve la operación y avisa al worker DESPUÉS de guardar', async () => {
      const order: string[] = [];
      locked.mockImplementation(async (work) => {
        const result = await work(ledger as unknown as LockedLedger);
        order.push('guardado');
        return result;
      });
      publish.mockImplementation(() => {
        order.push('aviso');
        return Promise.resolve(true);
      });

      const created = await service.create(data({ note: null }));

      expect(created).toMatchObject({ id: 100, type: 'buy', quantity: '10', price: '150' });
      expect(order).toEqual(['guardado', 'aviso']);
      expect(publish).toHaveBeenCalledWith('portfolio');
      expect(ledger.create).toHaveBeenCalledWith(
        expect.objectContaining({ instrumentId: 1, type: 'buy', date: '2026-03-02', fee: '0' }),
      );
    });

    it('un instrumento que no existe: 404, sin abrir el lock ni avisar', async () => {
      findInstrument.mockResolvedValue(null);
      await expect(service.create(data({ symbol: 'NOEXISTE' }))).rejects.toThrow(NotFoundException);
      await expect(service.create(data({ symbol: 'NOEXISTE' }))).rejects.toThrow(
        'No existe el instrumento NOEXISTE',
      );
      expect(locked).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it.each(['forex', 'index', 'commodity', 'bond'] as const)(
      'un instrumento de tipo %s: 400',
      async (type) => {
        findInstrument.mockResolvedValue(instrument('X', { type }));
        await expect(service.create(data())).rejects.toThrow(NOT_HOLDABLE_ERROR);
        expect(locked).not.toHaveBeenCalled();
      },
    );

    it.each(['USD', 'EUR', 'GBP', 'GBX'])('la divisa %s se admite', async (currency) => {
      findInstrument.mockResolvedValue(instrument('AAPL', { currency }));
      await expect(service.create(data())).resolves.toBeDefined();
    });

    it.each(['JPY', 'MXN', 'CHF'])(
      'la divisa %s no se sabe convertir: 400 con el símbolo y la divisa',
      async (currency) => {
        findInstrument.mockResolvedValue(instrument('AAPL', { currency }));
        await expect(service.create(data())).rejects.toThrow(BadRequestException);
        await expect(service.create(data())).rejects.toThrow(
          unsupportedCurrencyError('AAPL', currency),
        );
        expect(unsupportedCurrencyError('AAPL', currency)).toContain(currency);
        expect(locked).not.toHaveBeenCalled();
        expect(publish).not.toHaveBeenCalled();
      },
    );

    it('un instrumento dado de baja se acepta (el historial no desaparece)', async () => {
      findInstrument.mockResolvedValue(instrument('AAPL', { isActive: false }));
      await expect(service.create(data())).resolves.toBeDefined();
    });

    it('una venta de más: 409 insufficient_quantity y NO avisa al worker', async () => {
      ledger.rows.mockResolvedValue([row({ id: 1, type: 'buy', quantity: '5', price: '10' })]);
      ledger.create.mockImplementation((write) => Promise.resolve(recordOf({ ...write, id: 2 })));

      const error = await service
        .create(data({ type: 'sell', quantity: '6', date: '2026-03-02' }))
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      const body = (error as ConflictException).getResponse();
      expect(isInsufficientQuantityError(body)).toBe(true);
      expect(body).toMatchObject({
        message: 'No puedes vender 6 AAPL el 2 de marzo de 2026: ese día solo tenías 5.',
        details: { symbol: 'AAPL', date: '2026-03-02', available: '5', requested: '6' },
      });
      expect(publish).not.toHaveBeenCalled();
    });

    it('el símbolo del mensaje es el del instrumento del fallo, consultado dentro del lock', async () => {
      findInstrument.mockResolvedValue(instrument('MSFT'));
      ledger.create.mockImplementation((write) =>
        Promise.resolve(recordOf({ ...write, id: 2 }, 'MSFT')),
      );

      const error = await service
        .create(data({ symbol: 'MSFT', type: 'sell', quantity: '1' }))
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        details: { symbol: 'MSFT', available: '0' },
      });
      expect(ledger.symbols).toHaveBeenCalledWith([2]);
    });

    it('un dividendo sin compra: 409 dividend_without_position', async () => {
      ledger.create.mockImplementation((write) => Promise.resolve(recordOf({ ...write, id: 2 })));
      const error = await service
        .create(data({ type: 'dividend', quantity: null, price: null, amount: '5' }))
        .catch((e: unknown) => e);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'dividend_without_position',
      });
      expect(publish).not.toHaveBeenCalled();
    });

    it('si avisar al worker falla (devuelve false), la operación ya guardada se devuelve igual', async () => {
      publish.mockResolvedValue(false);
      await expect(service.create(data())).resolves.toMatchObject({ id: 100 });
    });
  });

  describe('update', () => {
    it('operación inexistente: 404', async () => {
      ledger.find.mockResolvedValue(null);
      await expect(service.update(5, data())).rejects.toThrow(noTransaction(5));
      expect(ledger.update).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it('un símbolo que no existe: 404 antes de abrir el lock', async () => {
      findInstrument.mockResolvedValue(null);
      await expect(service.update(5, data({ symbol: 'NOEXISTE' }))).rejects.toThrow(
        NotFoundException,
      );
      expect(locked).not.toHaveBeenCalled();
    });

    it('reemplaza la operación, valida el libro y avisa', async () => {
      const existing = row({ id: 5, type: 'buy', quantity: '10', price: '100' });
      ledger.find.mockResolvedValue(recordOf(existing));
      ledger.rows.mockResolvedValue([existing]);

      const updated = await service.update(5, data({ quantity: '12' }));

      expect(updated).toMatchObject({ id: 5, quantity: '12' });
      expect(ledger.update).toHaveBeenCalledWith(5, expect.objectContaining({ quantity: '12' }));
      expect(publish).toHaveBeenCalledWith('portfolio');
    });

    it('bajar una compra por debajo de una venta posterior: 409 sobre la venta, sin avisar', async () => {
      const buy = row({ id: 5, type: 'buy', quantity: '10', price: '100', date: '2026-03-01' });
      const sale = row({ id: 6, type: 'sell', quantity: '8', price: '110', date: '2026-03-05' });
      ledger.find.mockResolvedValue(recordOf(buy));
      ledger.rows.mockResolvedValue([buy, sale]);

      const error = await service
        .update(5, data({ quantity: '5', date: '2026-03-01' }))
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'insufficient_quantity',
        message: expect.stringContaining('No se puede guardar este cambio: la venta de 8 AAPL'),
        details: { date: '2026-03-05', available: '5', requested: '8' },
      });
      expect(publish).not.toHaveBeenCalled();
    });

    it('con cambio de símbolo valida el instrumento viejo (sale la compra que cubría una venta)', async () => {
      const buy = row({ id: 5, type: 'buy', quantity: '10', price: '100', date: '2026-03-01' });
      const sale = row({ id: 6, type: 'sell', quantity: '4', price: '110', date: '2026-03-05' });
      ledger.find.mockResolvedValue(recordOf(buy));
      ledger.rows.mockResolvedValue([buy, sale]);

      const error = await service
        .update(5, data({ symbol: 'MSFT', date: '2026-03-01' }))
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'insufficient_quantity',
        details: { symbol: 'AAPL', requested: '4', available: '0' },
      });
    });

    it('con cambio de símbolo valida el instrumento nuevo (una venta sin compra allí)', async () => {
      const buy = row({ id: 5, type: 'buy', quantity: '10', price: '100', date: '2026-03-01' });
      const sale = row({ id: 6, type: 'sell', quantity: '4', price: '110', date: '2026-03-05' });
      ledger.find.mockResolvedValue(recordOf(sale));
      ledger.rows.mockResolvedValue([buy, sale]);

      const error = await service
        .update(6, data({ symbol: 'MSFT', type: 'sell', quantity: '4', date: '2026-03-05' }))
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        message: 'No puedes vender 4 MSFT el 5 de marzo de 2026: ese día no tenías ninguna.',
        details: { symbol: 'MSFT' },
      });
    });
  });

  describe('remove', () => {
    it('operación inexistente: 404', async () => {
      ledger.find.mockResolvedValue(null);
      await expect(service.remove(9)).rejects.toThrow(noTransaction(9));
      expect(ledger.remove).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });

    it('borra y avisa si el libro sigue siendo válido', async () => {
      const buy = row({ id: 5, type: 'buy', quantity: '10', price: '100' });
      ledger.find.mockResolvedValue(recordOf(buy));
      ledger.rows.mockResolvedValue([buy]);

      await expect(service.remove(5)).resolves.toBeUndefined();

      expect(ledger.remove).toHaveBeenCalledWith(5);
      expect(publish).toHaveBeenCalledWith('portfolio');
    });

    it('una compra que ya se vendió: 409 que habla de la venta posterior y no borra nada', async () => {
      const buy = row({ id: 5, type: 'buy', quantity: '10', price: '100', date: '2026-03-01' });
      const sale = row({ id: 6, type: 'sell', quantity: '4', price: '110', date: '2026-03-05' });
      ledger.find.mockResolvedValue(recordOf(buy));
      ledger.rows.mockResolvedValue([buy, sale]);

      const error = await service.remove(5).catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'insufficient_quantity',
        message:
          'No se puede borrar esta operación: la venta de 4 AAPL del 5 de marzo de 2026 se quedaría sin unidades suficientes (no tendrías ninguna). Ajusta o borra antes esa venta.',
      });
      expect(ledger.remove).not.toHaveBeenCalled();
      expect(publish).not.toHaveBeenCalled();
    });
  });

  describe('list', () => {
    const record = (id: number, date: string): TransactionRecord =>
      recordOf(row({ id, type: 'buy', quantity: '1', price: '1', date }));

    it('pide una operación de más para saber si hay otra página, con el límite por defecto', async () => {
      await service.list({});
      expect(list).toHaveBeenCalledWith({
        symbol: undefined,
        type: undefined,
        from: undefined,
        to: undefined,
        before: undefined,
        take: TRANSACTIONS_DEFAULT_LIMIT + 1,
      });
    });

    it('el cursor es la fecha y el id de la última operación de la página', async () => {
      list.mockResolvedValue([
        record(9, '2026-03-02'),
        record(8, '2026-03-02'),
        record(7, '2026-03-01'),
      ]);
      const page = await service.list({ limit: 2 });
      expect(page.items.map((item) => item.id)).toEqual([9, 8]);
      expect(page.nextCursor).toBe(encodeCursor({ d: '2026-03-02', i: 8 }));
    });

    it('sin más páginas no hay cursor', async () => {
      list.mockResolvedValue([record(9, '2026-03-02')]);
      expect((await service.list({ limit: 2 })).nextCursor).toBeNull();
    });

    it('el cursor y los filtros llegan al repositorio', async () => {
      await service.list({
        symbol: 'AAPL',
        type: 'sell',
        from: '2026-01-01',
        to: '2026-03-31',
        limit: 10,
        cursor: encodeCursor({ d: '2026-03-02', i: 8 }),
      });
      expect(list).toHaveBeenCalledWith({
        symbol: 'AAPL',
        type: 'sell',
        from: '2026-01-01',
        to: '2026-03-31',
        before: { date: '2026-03-02', id: 8 },
        take: 11,
      });
    });

    it.each([
      ['basura', '!!!'],
      ['una fecha imposible', encodeCursor({ d: '2026-02-30', i: 1 })],
      ['sin fecha', encodeCursor({ i: 1 })],
      ['un id inválido', encodeCursor({ d: '2026-03-02', i: 0 })],
      ['un id texto', encodeCursor({ d: '2026-03-02', i: '1' })],
      ['el cursor de los avisos', encodeCursor({ i: 5 })],
    ])('rechaza un cursor %s con un 400', async (_name, cursor) => {
      await expect(service.list({ cursor })).rejects.toThrow(INVALID_CURSOR_ERROR);
      expect(list).not.toHaveBeenCalled();
    });
  });
});
