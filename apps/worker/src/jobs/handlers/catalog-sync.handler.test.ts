import { IRISH_ETFS, MockMarketDataProvider } from '@invertir/market-data';
import type { Instrument } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  FakeCatalogKindStore,
  FakeInstrumentStore,
  recordingLogger,
  SpyProvider,
} from '../../../test/helpers/fakes';
import type { DataKind } from '../../data-kind/data-kind';
import { CatalogSyncHandler } from './catalog-sync.handler';

const NOW = new Date('2026-11-30T16:00:00Z');
const stock = (symbol: string): Instrument => ({
  symbol,
  name: symbol,
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
});

function setup(
  options: {
    catalog?: Instrument[];
    tracked?: string[];
    /** Qué hace el recálculo del seguimiento (por defecto, nada). */
    recalculate?: () => Promise<void>;
    /** Tipo de datos con el que corre el worker (por defecto, `mock`). */
    dataKind?: DataKind;
    /** Error al encolar jobs (por defecto, ninguno). */
    enqueueError?: Error;
  } = {},
) {
  const catalogKind = new FakeCatalogKindStore();
  const provider = new SpyProvider(new MockMarketDataProvider({ now: () => NOW }));
  if (options.catalog) provider.listInstruments = async () => options.catalog as Instrument[];
  const instruments = new FakeInstrumentStore();
  const logger = recordingLogger();
  const enqueued: string[] = [];
  /** Lo que ocurrió, en orden: `recalcular` y `encolar:<job>`. */
  const order: string[] = [];
  const handler = new CatalogSyncHandler({
    provider,
    instruments,
    getTrackedSymbols: () => options.tracked ?? ['AAPL', 'EUR/USD'],
    enqueue: async (name) => {
      if (options.enqueueError) throw options.enqueueError;
      enqueued.push(name);
      order.push(`encolar:${name}`);
    },
    recalculateTracking: async () => {
      order.push('recalcular');
      await options.recalculate?.();
    },
    catalogKind,
    dataKind: options.dataKind ?? 'mock',
    logger,
    now: () => NOW,
    isStopping: () => false,
  });
  return { handler, instruments, logger, enqueued, order, provider, catalogKind };
}

describe('CatalogSyncHandler', () => {
  it('vuelca el catálogo del proveedor, marca los seguidos y encola backfill', async () => {
    const { handler, instruments, enqueued, provider } = setup();
    const catalogSize = (await provider.listInstruments()).length;

    const summary = await handler.run();

    expect(summary).toMatchObject({ symbols: catalogSize, rows: catalogSize, failures: 0 });
    expect(await instruments.countAll()).toBe(catalogSize);
    expect(instruments.rows.get('AAPL')?.isTracked).toBe(true);
    expect(instruments.rows.get('EUR/USD')?.isTracked).toBe(true);
    expect(instruments.rows.get('MSFT')?.isTracked).toBe(false);
    expect(enqueued).toEqual(['backfill']);
  });

  it('el catálogo del mock incluye los ETF irlandeses', async () => {
    const { handler, instruments } = setup();

    await handler.run();

    for (const entry of IRISH_ETFS) {
      expect(instruments.rows.has(entry.instrument.symbol)).toBe(true);
    }
  });

  it('desactiva (sin borrar) los instrumentos que ya no vienen si el catálogo nuevo es completo', async () => {
    const { handler, instruments } = setup({
      catalog: [stock('AAPL'), stock('MSFT'), stock('NVDA')],
    });
    instruments.seed([{ symbol: 'AAPL' }, { symbol: 'MSFT' }, { symbol: 'OLD1' }]);

    await handler.run();

    expect(instruments.rows.get('OLD1')?.isActive).toBe(false);
    expect(instruments.rows.has('OLD1')).toBe(true);
    expect(instruments.rows.get('NVDA')?.isActive).toBe(true);
    expect(await instruments.countActive()).toBe(3);
  });

  it('PROTECCIÓN: con menos del 50 % de los activos actuales no desactiva nada', async () => {
    const { handler, instruments, logger } = setup({ catalog: [stock('AAPL'), stock('MSFT')] });
    instruments.seed(Array.from({ length: 10 }, (_, i) => ({ symbol: `SYM${i}` })));

    const summary = await handler.run();

    expect(await instruments.countActive()).toBe(12); // 10 previos + AAPL y MSFT nuevos
    expect(instruments.rows.get('SYM0')?.isActive).toBe(true);
    expect(summary.detail).toBe('sin desactivar nada');
    expect(logger.text('warn')).toContain('respuesta parcial');
  });

  it('con exactamente el 50 % sí desactiva', async () => {
    const { handler, instruments } = setup({
      catalog: [stock('A'), stock('B'), stock('C'), stock('D'), stock('E')],
    });
    instruments.seed(Array.from({ length: 10 }, (_, i) => ({ symbol: `X${i}` })));

    await handler.run();

    expect(instruments.rows.get('X0')?.isActive).toBe(false);
  });

  it('reactiva un instrumento que vuelve al catálogo', async () => {
    const { handler, instruments } = setup({ catalog: [stock('AAPL')] });
    instruments.seed([{ symbol: 'AAPL', isActive: false }]);

    await handler.run();

    expect(instruments.rows.get('AAPL')?.isActive).toBe(true);
  });

  it('avisa de los símbolos seguidos que no están en el catálogo', async () => {
    const { handler, logger } = setup({
      catalog: [stock('AAPL')],
      tracked: ['AAPL', 'ZZZZ', 'EUR/USD'],
    });

    await handler.run();

    const warnings = logger.text('warn');
    expect(warnings).toContain('2 símbolo(s) seguidos no están en el catálogo');
    expect(warnings).toContain('ZZZZ, EUR/USD');
  });

  it('quita del catálogo los símbolos repetidos', async () => {
    const { handler, instruments } = setup({ catalog: [stock('AAPL'), stock('AAPL')] });

    const summary = await handler.run();

    expect(summary.symbols).toBe(1);
    expect(await instruments.countAll()).toBe(1);
  });

  it('un catálogo vacío falla (se reintenta) sin cambiar nada ni encolar backfill', async () => {
    const { handler, instruments, enqueued } = setup({ catalog: [] });
    instruments.seed([{ symbol: 'AAPL' }]);

    await expect(handler.run()).rejects.toThrow('catálogo vacío');
    expect(instruments.rows.get('AAPL')?.isActive).toBe(true);
    expect(enqueued).toEqual([]);
  });

  it('recalcula el seguimiento al terminar, tras volcar el catálogo y antes de encolar backfill', async () => {
    let catalogued = 0;
    const holder: { instruments?: FakeInstrumentStore } = {};
    const { handler, instruments, order } = setup({
      tracked: ['AAPL'],
      // El recálculo ya ve el catálogo nuevo: es lo que permite cargar un par que acaba de entrar.
      recalculate: async () => {
        catalogued = (await holder.instruments?.countAll()) ?? 0;
      },
    });
    holder.instruments = instruments;

    await handler.run();

    expect(catalogued).toBeGreaterThan(1);
    expect(order).toEqual(['recalcular', 'encolar:backfill']);
  });

  it('un fallo del recálculo no tumba el job: se avisa en el log y se encola backfill igual', async () => {
    const { handler, logger, enqueued } = setup({
      recalculate: async () => {
        throw new Error('Redis caído');
      },
    });

    const summary = await handler.run();

    expect(summary.failures).toBe(0);
    expect(enqueued).toEqual(['backfill']);
    expect(logger.text('warn')).toContain('no se pudo recalcular el seguimiento');
    expect(logger.text('warn')).toContain('Redis caído');
  });

  it('con un catálogo vacío no recalcula (el job se reintenta entero)', async () => {
    const { handler, order } = setup({ catalog: [] });

    await expect(handler.run()).rejects.toThrow('catálogo vacío');

    expect(order).toEqual([]);
  });

  it('actualiza is_tracked de los que ya existían si cambió la lista de seguidos', async () => {
    const { handler, instruments } = setup({
      catalog: [stock('AAPL'), stock('MSFT')],
      tracked: ['MSFT'],
    });
    instruments.seed([{ symbol: 'AAPL', isTracked: true }, { symbol: 'MSFT' }]);

    await handler.run();

    expect(instruments.rows.get('AAPL')?.isTracked).toBe(false);
    expect(instruments.rows.get('MSFT')?.isTracked).toBe(true);
  });
});

/**
 * El registro de con qué tipo de datos (`mock` o `real`) terminó bien la última sincronización, que el
 * arranque usa para no dar por fresco un catálogo del otro tipo.
 */
describe('CatalogSyncHandler: tipo de datos del catálogo', () => {
  it('al terminar bien anota el tipo de datos con el que corre el worker', async () => {
    const mock = setup();
    const real = setup({ dataKind: 'real' });

    await mock.handler.run();
    await real.handler.run();

    expect(mock.catalogKind.recorded).toEqual(['mock']);
    expect(real.catalogKind.recorded).toEqual(['real']);
  });

  it('lo anota lo último, después de recalcular el seguimiento y de encolar backfill', async () => {
    const { handler, catalogKind, order } = setup();
    const record = catalogKind.record.bind(catalogKind);
    catalogKind.record = async (kind) => {
      order.push(`anotar:${kind}`);
      await record(kind);
    };

    await handler.run();

    expect(order).toEqual(['recalcular', 'encolar:backfill', 'anotar:mock']);
  });

  it('un catálogo vacío falla y no anota nada', async () => {
    const { handler, catalogKind } = setup({ catalog: [] });

    await expect(handler.run()).rejects.toThrow('catálogo vacío');

    expect(catalogKind.recorded).toEqual([]);
  });

  it('si el proveedor falla no anota nada', async () => {
    const { handler, provider, catalogKind } = setup();
    provider.listInstruments = async () => {
      throw new Error('Twelve Data no responde');
    };

    await expect(handler.run()).rejects.toThrow('no responde');

    expect(catalogKind.recorded).toEqual([]);
  });

  it('si falla al volcar el catálogo en la BD no anota nada', async () => {
    const { handler, instruments, catalogKind } = setup();
    instruments.upsertCatalog = async () => {
      throw new Error('conexión con PostgreSQL perdida');
    };

    await expect(handler.run()).rejects.toThrow('PostgreSQL');

    expect(catalogKind.recorded).toEqual([]);
  });

  it('si falla el encolado de backfill el job lanza (se reintenta) y no anota nada', async () => {
    const { handler, catalogKind } = setup({ enqueueError: new Error('Redis caído') });

    await expect(handler.run()).rejects.toThrow('Redis caído');

    expect(catalogKind.recorded).toEqual([]);
  });

  it('un fallo del recálculo (solo se registra en el log) no impide anotarlo: el catálogo ya está guardado', async () => {
    const { handler, catalogKind } = setup({
      recalculate: async () => {
        throw new Error('Redis caído');
      },
    });

    await handler.run();

    expect(catalogKind.recorded).toEqual(['mock']);
  });

  it('real a mock: la protección del 50 % impide desactivar los ~19 700 reales; solo se reescriben los del mock', async () => {
    const { handler, instruments, logger, catalogKind, provider } = setup({ tracked: [] });
    const mockSize = (await provider.listInstruments()).length;
    instruments.seed(Array.from({ length: 19_700 }, (_, i) => ({ symbol: `REAL${i}` })));

    const summary = await handler.run();

    expect(summary.detail).toBe('sin desactivar nada');
    expect(logger.text('warn')).toContain('respuesta parcial');
    // Los reales siguen activos (más los del mock que no existían).
    expect(instruments.rows.get('REAL0')?.isActive).toBe(true);
    expect(await instruments.countActive()).toBe(19_700 + mockSize);
    expect(catalogKind.recorded).toEqual(['mock']);
  });

  it('mock a real: el catálogo real (más del 50 %) desactiva los instrumentos que solo existían en el mock', async () => {
    const { handler, instruments, catalogKind } = setup({
      catalog: Array.from({ length: 100 }, (_, i) => stock(`REAL${i}`)),
      dataKind: 'real',
      tracked: [],
    });
    instruments.seed(Array.from({ length: 31 }, (_, i) => ({ symbol: `MOCK${i}` })));

    const summary = await handler.run();

    expect(summary.detail).toBe('31 desactivados');
    expect(instruments.rows.get('MOCK0')?.isActive).toBe(false);
    expect(instruments.rows.get('REAL0')?.isActive).toBe(true);
    expect(await instruments.countActive()).toBe(100);
    expect(catalogKind.recorded).toEqual(['real']);
  });
});
