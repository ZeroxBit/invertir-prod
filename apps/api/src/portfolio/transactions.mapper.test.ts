import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { toPortfolioTransaction } from './transactions.mapper';
import type { TransactionRecord } from './portfolio.types';

const instrument: TransactionRecord['instrument'] = {
  id: 1,
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  micCode: 'XNGS',
  type: 'stock',
  currency: 'USD',
};

function record(overrides: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: 7,
    instrumentId: 1,
    type: 'buy',
    tradeDate: new Date('2026-03-02T00:00:00.000Z'),
    quantity: new Prisma.Decimal('10.5000000000'),
    price: new Prisma.Decimal('150.25000000'),
    amount: null,
    fee: new Prisma.Decimal('0E-8'),
    splitFrom: null,
    splitTo: null,
    fxRate: null,
    note: null,
    createdAt: new Date('2026-04-01T12:00:00.000Z'),
    updatedAt: new Date('2026-04-01T12:30:00.000Z'),
    instrument,
    ...overrides,
  };
}

describe('toPortfolioTransaction', () => {
  it('los decimales salen sin ceros de relleno y la fecha como YYYY-MM-DD', () => {
    expect(toPortfolioTransaction(record())).toEqual({
      id: 7,
      instrument: {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        type: 'stock',
        currency: 'USD',
        micCode: 'XNGS',
      },
      type: 'buy',
      date: '2026-03-02',
      quantity: '10.5',
      price: '150.25',
      amount: null,
      fee: '0',
      splitFrom: null,
      splitTo: null,
      fxRate: null,
      note: null,
      createdAt: '2026-04-01T12:00:00.000Z',
      updatedAt: '2026-04-01T12:30:00.000Z',
    });
  });

  it('nunca usa notación científica, ni con cantidades diminutas ni enormes', () => {
    const result = toPortfolioTransaction(
      record({
        quantity: new Prisma.Decimal('0.00000001'),
        price: new Prisma.Decimal('1e-8'),
        fee: new Prisma.Decimal('1e-8'),
        fxRate: new Prisma.Decimal('0.0000000001'),
      }),
    );
    expect(result.quantity).toBe('0.00000001');
    expect(result.price).toBe('0.00000001');
    expect(result.fee).toBe('0.00000001');
    expect(result.fxRate).toBe('0.0000000001');

    const big = toPortfolioTransaction(
      record({ quantity: new Prisma.Decimal('99999999999999.9999999999') }),
    );
    expect(big.quantity).toBe('99999999999999.9999999999');
  });

  it('dividendo y split: los campos que no tocan van en null', () => {
    const dividend = toPortfolioTransaction(
      record({
        type: 'dividend',
        quantity: null,
        price: null,
        amount: new Prisma.Decimal('12.50'),
        note: 'trimestral',
      }),
    );
    expect(dividend).toMatchObject({
      type: 'dividend',
      quantity: null,
      price: null,
      amount: '12.5',
      note: 'trimestral',
    });
    const split = toPortfolioTransaction(
      record({ type: 'split', quantity: null, price: null, splitFrom: 1, splitTo: 4 }),
    );
    expect(split).toMatchObject({ splitFrom: 1, splitTo: 4, quantity: null, price: null });
  });

  it('la fecha no depende de la zona horaria del servidor', () => {
    expect(
      toPortfolioTransaction(record({ tradeDate: new Date('2026-12-31T00:00:00.000Z') })).date,
    ).toBe('2026-12-31');
  });
});
