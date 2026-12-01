import { Logger } from '@nestjs/common';
import { beforeAll, describe, expect, it } from 'vitest';

import { FakeInstrumentStore, FakeQuoteStore, FakeQueue } from '../../test/helpers/fakes';
import { parseWorkerConfig, type WorkerConfig } from '../config/env.schema';
import { JobsStartup } from './jobs.startup';

const NOW = new Date('2026-11-30T16:00:00Z');
const HOUR = 3_600_000;

const env = {
  DATABASE_URL: 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public',
  REDIS_URL: 'redis://localhost:6390',
  TRACKED_SYMBOLS: 'AAPL,EUR/USD',
};

function setup(
  options: { config?: Partial<WorkerConfig>; extraEnv?: Record<string, string> } = {},
) {
  const config = { ...parseWorkerConfig({ ...env, ...options.extraEnv }), ...options.config };
  const queue = new FakeQueue();
  const instruments = new FakeInstrumentStore();
  const quotes = new FakeQuoteStore();
  const startup = new JobsStartup(config, queue, instruments, quotes, () => NOW);
  return { startup, queue, instruments, quotes, config };
}

/** Catálogo con instrumentos de ejemplo, actualizado hace `ageMs`. */
function seedCatalog(instruments: FakeInstrumentStore, ageMs: number) {
  const updatedAt = new Date(NOW.getTime() - ageMs);
  instruments.seed([
    { symbol: 'AAPL', isTracked: true, updatedAt },
    { symbol: 'EUR/USD', type: 'forex', isTracked: true, updatedAt },
    { symbol: 'CSPX.L', type: 'etf', isTracked: true, updatedAt },
    { symbol: 'SXR8.DE', type: 'etf', isTracked: true, updatedAt },
  ]);
}

/** Cotización escrita de todos los ETF irlandeses seguidos hace `ageMs`. */
function seedIrishQuotes(instruments: FakeInstrumentStore, quotes: FakeQuoteStore, ageMs: number) {
  for (const symbol of ['CSPX.L', 'SXR8.DE']) {
    quotes.quotes.set(instruments.idOf(symbol), {
      quote: {} as never,
      writtenAt: new Date(NOW.getTime() - ageMs),
    });
  }
}

describe('JobsStartup', () => {
  beforeAll(() => {
    Logger.overrideLogger(false); // sin ruido en la salida de los tests
  });

  it('registra los cinco jobs periódicos', async () => {
    const { startup, queue } = setup();

    await startup.run();

    expect(queue.schedulers.map((s) => s.id)).toEqual([
      'catalog-sync',
      'quotes-poll',
      'intraday-sync',
      'daily-sync-markets',
      'daily-sync-irish',
    ]);
    expect(queue.schedulers[1]).toMatchObject({ repeat: { every: 10_000 } }); // mock: 10 s
    expect(queue.schedulers[2]).toMatchObject({ repeat: { every: 60_000 } }); // mock: 60 s
    expect(queue.schedulers[3]?.template).toEqual({
      name: 'daily-sync',
      data: { scope: 'markets' },
    });
  });

  it('con instruments vacía encola catalog-sync, backfill y los ETF irlandeses, en ese orden', async () => {
    const { startup, queue } = setup();

    await startup.run();

    expect(queue.added).toEqual([
      { name: 'catalog-sync', data: undefined },
      { name: 'backfill', data: undefined },
      { name: 'daily-sync', data: { scope: 'irish' } },
      { name: 'quotes-poll', data: { staleOnly: true } },
    ]);
  });

  it('con el catálogo de más de 24 h encola catalog-sync', async () => {
    const { startup, queue, instruments, quotes } = setup();
    seedCatalog(instruments, 25 * HOUR);
    seedIrishQuotes(instruments, quotes, HOUR);

    await startup.run();

    expect(queue.addedNames).toEqual(['catalog-sync', 'backfill', 'daily-sync', 'quotes-poll']);
  });

  it('con el catálogo reciente NO encola catalog-sync, solo backfill', async () => {
    const { startup, queue, instruments, quotes } = setup();
    seedCatalog(instruments, 23 * HOUR);
    seedIrishQuotes(instruments, quotes, HOUR);

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
  });

  it('con el catálogo reciente pero sin cotización de hoy de los ETF irlandeses, los consulta', async () => {
    const { startup, queue, instruments } = setup();
    seedCatalog(instruments, HOUR);

    await startup.run();

    expect(queue.added).toEqual([
      { name: 'backfill', data: undefined },
      { name: 'daily-sync', data: { scope: 'irish' } },
      { name: 'quotes-poll', data: { staleOnly: true } },
    ]);
  });

  it('una cotización irlandesa de ayer no cuenta como de hoy', async () => {
    const { startup, queue, instruments, quotes } = setup();
    seedCatalog(instruments, HOUR);
    seedIrishQuotes(instruments, quotes, 17 * HOUR); // hace 17 h: 2026-11-29 23:00 UTC

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'daily-sync', 'quotes-poll']);
  });

  it('si falta la cotización de hoy de solo uno de los ETF irlandeses, los consulta', async () => {
    const { startup, queue, instruments, quotes } = setup();
    seedCatalog(instruments, HOUR);
    seedIrishQuotes(instruments, quotes, HOUR);
    quotes.quotes.delete(instruments.idOf('SXR8.DE'));

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'daily-sync', 'quotes-poll']);
  });

  it('sin ETF irlandeses seguidos no encola daily-sync', async () => {
    const { startup, queue, instruments } = setup({ extraEnv: { TRACK_IRISH_ETFS: 'false' } });
    seedCatalog(instruments, HOUR);

    await startup.run();

    expect(queue.addedNames).toEqual(['backfill', 'quotes-poll']);
  });

  it('el sondeo puntual de cotizaciones va siempre el último, tras catalog-sync y backfill', async () => {
    const { startup, queue } = setup();

    await startup.run();

    expect(queue.addedNames.at(-1)).toBe('quotes-poll');
    expect(queue.added.at(-1)?.data).toEqual({ staleOnly: true });
    expect(queue.addedNames.indexOf('quotes-poll')).toBeGreaterThan(
      queue.addedNames.indexOf('backfill'),
    );
    expect(queue.addedNames.filter((name) => name === 'quotes-poll')).toHaveLength(1);
  });

  it('alinea is_tracked con TRACKED_SYMBOLS aunque el catálogo sea reciente', async () => {
    const { startup, instruments } = setup({
      extraEnv: { TRACKED_SYMBOLS: 'MSFT', TRACK_IRISH_ETFS: 'false' },
    });
    seedCatalog(instruments, HOUR);
    instruments.seed([{ symbol: 'MSFT' }]);

    await startup.run();

    expect(instruments.rows.get('MSFT')?.isTracked).toBe(true);
    expect(instruments.rows.get('AAPL')?.isTracked).toBe(false);
  });
});
