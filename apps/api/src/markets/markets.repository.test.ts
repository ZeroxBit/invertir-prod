import { SPARKLINE_SESSIONS } from '@invertir/shared';
import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';

import type { PrismaService } from '../prisma/prisma.service';
import { MarketsRepository, toOverviewRow } from './markets.repository';
import type { OverviewSqlRow } from './markets.types';

const QUOTED_AT = new Date('2026-12-01T14:59:00.000Z');

const sqlRow = (overrides: Partial<OverviewSqlRow> = {}): OverviewSqlRow => ({
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
  micCode: 'XNGS',
  price: 190.5,
  change: 1.5,
  changePercent: 0.79,
  volume: 52_000_000,
  previousClose: 189,
  dayHigh: 191.2,
  dayLow: 188.7,
  quotedAt: QUOTED_AT,
  closes: [188, 189, 190.5],
  ...overrides,
});

describe('toOverviewRow', () => {
  it('separa el resumen del instrumento, la cotización y los cierres', () => {
    expect(toOverviewRow(sqlRow())).toEqual({
      instrument: {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        type: 'stock',
        currency: 'USD',
        micCode: 'XNGS',
      },
      quote: {
        price: 190.5,
        change: 1.5,
        changePercent: 0.79,
        volume: 52_000_000,
        previousClose: 189,
        dayHigh: 191.2,
        dayLow: 188.7,
        quotedAt: QUOTED_AT,
      },
      closes: [188, 189, 190.5],
    });
  });

  it('sin fila en quotes_latest, quote es null', () => {
    const row = toOverviewRow(
      sqlRow({
        price: null,
        change: null,
        changePercent: null,
        volume: null,
        previousClose: null,
        dayHigh: null,
        dayLow: null,
        quotedAt: null,
      }),
    );

    expect(row.quote).toBeNull();
  });

  it('sin velas diarias, closes es una lista vacía', () => {
    expect(toOverviewRow(sqlRow({ closes: null })).closes).toEqual([]);
  });

  it('omite micCode si el instrumento no lo tiene', () => {
    expect(toOverviewRow(sqlRow({ micCode: null })).instrument).not.toHaveProperty('micCode');
  });

  it('una cotización con variación 0 y volumen 0 sigue siendo una cotización', () => {
    const row = toOverviewRow(sqlRow({ change: 0, changePercent: 0, volume: 0 }));

    expect(row.quote).toMatchObject({ change: 0, changePercent: 0, volume: 0 });
  });
});

describe('MarketsRepository.listTracked', () => {
  function setup(rows: OverviewSqlRow[]) {
    const queryRaw = vi.fn().mockResolvedValue(rows);
    const repository = new MarketsRepository({ $queryRaw: queryRaw } as unknown as PrismaService);
    const lastSql = (): Prisma.Sql => {
      const [strings, ...values] = queryRaw.mock.calls.at(-1) as [
        TemplateStringsArray,
        ...unknown[],
      ];
      return Prisma.sql(strings, ...values);
    };
    return { repository, queryRaw, lastSql };
  }

  it('hace UNA sola consulta, sin una por instrumento', async () => {
    const { repository, queryRaw } = setup([sqlRow(), sqlRow({ symbol: 'MSFT' })]);

    const rows = await repository.listTracked();

    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(rows.map((row) => row.instrument.symbol)).toEqual(['AAPL', 'MSFT']);
  });

  it('une la cotización con LEFT JOIN y los cierres con LEFT JOIN LATERAL, solo de seguidos y activos', async () => {
    const { repository, lastSql } = setup([]);

    await repository.listTracked();

    const flat = lastSql().text.replace(/\s+/g, ' ');
    expect(flat).toContain('FROM instruments i');
    expect(flat).toContain('LEFT JOIN quotes_latest q ON q.instrument_id = i.id');
    expect(flat).toContain('LEFT JOIN LATERAL (');
    expect(flat).toContain(
      'FROM candles_1d c WHERE c.instrument_id = i.id ORDER BY c.time DESC LIMIT $1',
    );
    expect(flat).toContain('array_agg(last_closes.close ORDER BY last_closes.time)');
    expect(flat).toContain('WHERE i.is_tracked AND i.is_active');
  });

  it(`pide los últimos ${SPARKLINE_SESSIONS} cierres, como parámetro`, async () => {
    const { repository, lastSql } = setup([]);

    await repository.listTracked();

    expect(lastSql().values).toEqual([SPARKLINE_SESSIONS]);
    expect(SPARKLINE_SESSIONS).toBe(30);
  });
});
