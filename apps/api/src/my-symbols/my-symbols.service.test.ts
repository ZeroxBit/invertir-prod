import type { TransactionType } from '@invertir/shared';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import { MySymbolsService } from './my-symbols.service';

interface TransactionRecord {
  id: number;
  instrumentId: number;
  type: TransactionType;
  tradeDate: Date;
  quantity: Prisma.Decimal | null;
  price: Prisma.Decimal | null;
  amount: Prisma.Decimal | null;
  fee: Prisma.Decimal;
  splitFrom: number | null;
  splitTo: number | null;
  fxRate: Prisma.Decimal | null;
}

let nextId = 1;
const record = (
  instrumentId: number,
  type: TransactionType,
  date: string,
  fields: { quantity?: string; split?: [number, number] } = {},
): TransactionRecord => ({
  id: nextId++,
  instrumentId,
  type,
  tradeDate: new Date(`${date}T00:00:00.000Z`),
  quantity: fields.quantity === undefined ? null : new Prisma.Decimal(fields.quantity),
  price: type === 'buy' || type === 'sell' ? new Prisma.Decimal('100') : null,
  amount: null,
  fee: new Prisma.Decimal(0),
  splitFrom: fields.split?.[0] ?? null,
  splitTo: fields.split?.[1] ?? null,
  fxRate: null,
});

describe('MySymbolsService', () => {
  const symbolsById = new Map([
    [1, 'AAPL'],
    [2, 'MSFT'],
    [3, 'NVDA'],
    [4, 'TSLA'],
    [5, 'AMZN'],
  ]);
  const prisma = {
    favorite: { findMany: vi.fn() },
    transaction: { findMany: vi.fn() },
    instrument: { findMany: vi.fn() },
  };
  let service: MySymbolsService;

  beforeEach(() => {
    vi.resetAllMocks();
    prisma.favorite.findMany.mockResolvedValue([]);
    prisma.transaction.findMany.mockResolvedValue([]);
    prisma.instrument.findMany.mockImplementation(
      ({ where }: { where: { id: { in: number[] } } }) =>
        Promise.resolve(where.id.in.map((id) => ({ symbol: symbolsById.get(id) as string }))),
    );
    service = new MySymbolsService(prisma as unknown as PrismaService);
  });

  it('sin favoritos ni operaciones: vacío, y sin consultar el catálogo', async () => {
    expect(await service.symbols()).toEqual(new Set());
    expect(prisma.instrument.findMany).not.toHaveBeenCalled();
  });

  it('los favoritos cuentan', async () => {
    prisma.favorite.findMany.mockResolvedValue([
      { instrument: { symbol: 'AAPL' } },
      { instrument: { symbol: 'BRK.B' } },
    ]);
    expect(await service.symbols()).toEqual(new Set(['AAPL', 'BRK.B']));
  });

  it('las posiciones abiertas cuentan; las cerradas no', async () => {
    prisma.transaction.findMany.mockResolvedValue([
      record(2, 'buy', '2026-01-05', { quantity: '10' }),
      record(3, 'buy', '2026-01-05', { quantity: '10' }),
      record(3, 'sell', '2026-02-05', { quantity: '10' }),
    ]);
    expect(await service.symbols()).toEqual(new Set(['MSFT']));
  });

  it('un split cambia lo que queda: reducida a cero no cuenta; con resto, sí', async () => {
    prisma.transaction.findMany.mockResolvedValue([
      record(4, 'buy', '2026-01-05', { quantity: '10' }),
      record(4, 'split', '2026-02-01', { split: [1, 2] }),
      record(4, 'sell', '2026-02-10', { quantity: '20' }),
      record(5, 'buy', '2026-01-05', { quantity: '10' }),
      record(5, 'split', '2026-02-01', { split: [1, 2] }),
      record(5, 'sell', '2026-02-10', { quantity: '10' }),
    ]);
    expect(await service.symbols()).toEqual(new Set(['AMZN']));
  });

  it('une favoritos y posiciones sin repetir, y consulta el catálogo una sola vez', async () => {
    prisma.favorite.findMany.mockResolvedValue([{ instrument: { symbol: 'MSFT' } }]);
    prisma.transaction.findMany.mockResolvedValue([
      record(1, 'buy', '2026-01-05', { quantity: '1' }),
      record(2, 'buy', '2026-01-05', { quantity: '1' }),
    ]);
    expect(await service.symbols()).toEqual(new Set(['AAPL', 'MSFT']));
    expect(prisma.instrument.findMany).toHaveBeenCalledTimes(1);
  });

  it('un fallo de la base de datos llega a quien llama', async () => {
    prisma.favorite.findMany.mockRejectedValue(new Error('sin conexión'));
    await expect(service.symbols()).rejects.toThrow('sin conexión');
  });
});
