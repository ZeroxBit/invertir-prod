import { describe, expect, it, vi } from 'vitest';

import { MarketsService } from './markets.service';
import type { MarketsRepository } from './markets.repository';
import type { OverviewRow } from './markets.types';

const row = (symbol: string, changePercent: number): OverviewRow => ({
  instrument: {
    symbol,
    name: `${symbol} Inc.`,
    exchange: 'NASDAQ',
    type: 'stock',
    currency: 'USD',
  },
  quote: {
    price: 10,
    change: changePercent,
    changePercent,
    volume: 100,
    previousClose: 9,
    dayHigh: 11,
    dayLow: 8,
    quotedAt: new Date('2026-12-01T14:59:00.000Z'),
  },
  closes: [9, 10],
});

describe('MarketsService.getOverview', () => {
  it('construye la portada con los seguidos del repositorio y la hora del reloj', async () => {
    const listTracked = vi.fn().mockResolvedValue([row('AAPL', 1), row('MSFT', -2)]);
    const service = new MarketsService(
      { listTracked } as unknown as MarketsRepository,
      () => new Date('2026-12-01T15:00:00.000Z'),
    );

    const overview = await service.getOverview();

    expect(listTracked).toHaveBeenCalledTimes(1);
    expect(overview.generatedAt).toBe('2026-12-01T15:00:00.000Z');
    expect(overview.sections).toHaveLength(1);
    expect(overview.sections[0]).toMatchObject({ id: 'stocks', title: 'Acciones' });
    expect(overview.movers.gainers.map((item) => item.instrument.symbol)).toEqual(['AAPL']);
    expect(overview.movers.losers.map((item) => item.instrument.symbol)).toEqual(['MSFT']);
  });

  it('un error del repositorio se propaga (el filtro global lo convierte en 503 o 500)', async () => {
    const service = new MarketsService(
      { listTracked: vi.fn().mockRejectedValue(new Error('boom')) } as unknown as MarketsRepository,
      () => new Date(),
    );

    await expect(service.getOverview()).rejects.toThrow('boom');
  });
});
