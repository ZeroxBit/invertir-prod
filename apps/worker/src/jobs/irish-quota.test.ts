import { IRISH_ETFS } from '@invertir/market-data';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';
import { beforeAll, describe, expect, it } from 'vitest';

import {
  AlphaVantageSim,
  createAlphaVantageWorld,
  type BrokenKind,
} from '../../test/helpers/alpha-vantage-sim';
import {
  FakeAlertStore,
  FakeCatalogKindStore,
  FakeDailySyncMarker,
  FakeFavoriteStore,
  FakePortfolioStore,
  FakeQueue,
  FakeSetRedis,
} from '../../test/helpers/fakes';
import { createWorld } from '../../test/helpers/world';
import { parseWorkerConfig } from '../config/env.schema';
import { dataKindOf } from '../data-kind/data-kind';
import { JOB_ATTEMPTS, type JobData, type JobName } from '../constants';
import { TrackingState } from '../tracking/tracking-state';
import { TrackingService } from '../tracking/tracking.service';
import { toJobError } from './errors';
import { BackfillHandler } from './handlers/backfill.handler';
import { DailySyncHandler } from './handlers/daily-sync.handler';
import { JobsStartup } from './jobs.startup';

/**
 * Cuota de Alpha Vantage: 25 peticiones al día para los 8 ETF irlandeses. Reinicia el worker varias
 * veces seguidas (proceso nuevo, caché de series vacía, mismas BD y Redis) con un ETF que siempre
 * falla y cuenta las peticiones que llegan a Alpha Vantage. Con el worker de verdad: `JobsStartup`
 * encola, y `backfill` y `daily-sync` se ejecutan con los reintentos de BullMQ (3 intentos).
 */
const IRISH = IRISH_ETFS.map((entry) => entry.instrument.symbol);
const BROKEN = 'VUSA.L';
const START = new Date('2026-11-30T16:00:00Z');
const MINUTE = 60_000;

const env = {
  DATABASE_URL: 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public',
  REDIS_URL: 'redis://localhost:6390',
  TRACKED_SYMBOLS: 'CSPX.L', // más los 8 irlandeses de TRACK_IRISH_ETFS
};

async function createSimulation(
  brokenKind: BrokenKind | undefined,
  extraEnv: Record<string, string> = {},
) {
  const world = await createWorld(IRISH, START, { maxCandles: 60 });
  const av = createAlphaVantageWorld();
  if (brokenKind) av.broken.set(BROKEN, brokenKind);
  const marker = new FakeDailySyncMarker();
  const config = parseWorkerConfig({ ...env, ...extraEnv });
  const kind = dataKindOf(config.marketDataProvider);
  const catalogKind = new FakeCatalogKindStore(kind);

  /** Reinicia el worker a la hora `at` y ejecuta lo que encola (backfill y daily-sync). */
  async function restart(at: Date) {
    world.setNow(at);
    marker.marks.set('markets', { kind, at }); // el daily-sync de mercados no es de este test
    const process = new AlphaVantageSim(world.provider, av); // proceso nuevo: caché vacía
    const queue = new FakeQueue();
    const state = new TrackingState(config);
    const tracking = new TrackingService(
      config,
      state,
      new FakeFavoriteStore(),
      new FakePortfolioStore(),
      new FakeAlertStore(),
      world.instruments,
      queue,
      new FakeSetRedis(),
    );
    tracking.env = { TWELVE_DATA_API_KEY: 'x', ...env, ...extraEnv };
    const startup = new JobsStartup(
      config,
      queue,
      world.instruments,
      world.quotes,
      () => at,
      state,
      tracking,
      marker,
      catalogKind,
    );
    startup.env = { ...env, ...extraEnv };
    const handlers = createHandlers(process);
    const before = av.requests.length;
    await startup.run();
    await drain(queue.added, handlers);
    return { queue, requests: av.requests.length - before, handlers, process };
  }

  function createHandlers(provider: AlphaVantageSim) {
    return {
      backfill: new BackfillHandler({
        ...world.context,
        provider,
        candles: world.candles,
        getDailyOnlySymbols: () => [],
        getHistoryOnlySymbols: () => [],
        portfolio: world.portfolio,
        retryGuard: world.retryGuard,
      }),
      'daily-sync': new DailySyncHandler({
        ...world.context,
        provider,
        instruments: world.instruments,
        candles: world.candles,
        sink: world.sink,
        getDailyOnlySymbols: () => [],
        marker,
        dataKind: 'mock',
        retryGuard: world.retryGuard,
      }),
    };
  }

  /** Cuántas peticiones recibió cada ETF. */
  const requestsOf = (symbol: string) => av.requests.filter((item) => item === symbol).length;
  return { world, av, restart, createHandlers, requestsOf };
}

type Handlers = ReturnType<Awaited<ReturnType<typeof createSimulation>>['createHandlers']>;

/** Ejecuta en orden los jobs encolados, con los reintentos de BullMQ (3 intentos, sin los que no se reintentan). */
async function drain(
  jobs: ReadonlyArray<{ name: JobName; data: JobData | undefined }>,
  h: Handlers,
) {
  for (const job of jobs) {
    const handler = h[job.name as keyof Handlers];
    if (handler === undefined) continue; // quotes-poll y demás: no usan Alpha Vantage
    await runWithRetries(() => handler.run(job.data ?? {}));
  }
}

async function runWithRetries(run: () => Promise<unknown>): Promise<void> {
  for (let attempt = 1; attempt <= JOB_ATTEMPTS; attempt++) {
    try {
      await run();
      return;
    } catch (error) {
      if (toJobError(error) instanceof UnrecoverableError) return;
    }
  }
}

describe('cuota de Alpha Vantage con un ETF irlandés roto', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  const fiveBoots = async (kind: BrokenKind | undefined) => {
    const sim = await createSimulation(kind);
    const perBoot: number[] = [];
    for (let i = 0; i < 5; i++) {
      perBoot.push((await sim.restart(new Date(START.getTime() + i * MINUTE))).requests);
    }
    return { sim, perBoot, total: perBoot.reduce((sum, n) => sum + n, 0) };
  };

  it('sin ningún ETF roto: 8 peticiones en total (una por ETF), y los reinicios siguientes no gastan nada', async () => {
    const { perBoot, total } = await fiveBoots(undefined);

    expect(perBoot).toEqual([8, 0, 0, 0, 0]);
    expect(total).toBe(8);
  });

  it('ETF con fallo DEFINITIVO (not_found): una petición y frenado; 8 en total en cinco arranques', async () => {
    const { sim, perBoot, total } = await fiveBoots('definitive');

    expect(perBoot).toEqual([8, 0, 0, 0, 0]);
    expect(total).toBe(8);
    expect(sim.requestsOf(BROKEN)).toBe(1);
    expect(await sim.world.retryGuard.isBlocked(BROKEN)).toBe(true);
  });

  it('ETF con fallo TRANSITORIO: 3 peticiones (los 3 intentos del job) y frenado; 10 en total en cinco arranques', async () => {
    const { sim, perBoot, total } = await fiveBoots('transient');

    expect(perBoot).toEqual([10, 0, 0, 0, 0]);
    expect(total).toBe(10);
    expect(sim.requestsOf(BROKEN)).toBe(3);
    // Los demás ETF gastaron UNA petición cada uno.
    for (const symbol of IRISH.filter((item) => item !== BROKEN)) {
      expect(sim.requestsOf(symbol)).toBe(1);
    }
  });

  it('un fallo transitorio no deja al ETF sin datos 24 h a la primera: hacen falta 3 seguidos', async () => {
    const sim = await createSimulation('transient');
    const process = () => new AlphaVantageSim(sim.world.provider, sim.av);

    // Un solo intento de `backfill` falla (el proveedor tuvo un fallo transitorio)...
    await expect(sim.createHandlers(process()).backfill.run()).rejects.toThrow();
    expect(await sim.world.retryGuard.isBlocked(BROKEN)).toBe(false);
    // ...y el siguiente, ya recuperado el proveedor, carga el histórico sin esperar 24 h.
    sim.av.broken.delete(BROKEN);
    await sim.createHandlers(process()).backfill.run();

    expect(sim.world.candles.count('1d', BROKEN)).toBeGreaterThan(0);
    expect(sim.requestsOf(BROKEN)).toBe(2);
  });

  describe('cuota diaria agotada a mitad de los ocho', () => {
    const NEXT_DAY = new Date('2026-12-01T07:30:00Z');

    it('en el quinto ETF: nadie queda frenado por la cuota y, al día siguiente con cuota, los ocho se piden y tienen cotización', async () => {
      const sim = await createSimulation(undefined);
      sim.av.quota = 4; // Alpha Vantage atiende 4 peticiones y rechaza las siguientes
      const perBoot: number[] = [];
      for (let i = 0; i < 3; i++) {
        perBoot.push((await sim.restart(new Date(START.getTime() + i * MINUTE))).requests);
      }

      // Cuatro ETF con cotización y velas; los otros cuatro, sin nada pero sin culpa.
      expect(new Set(sim.world.sink.symbols).size).toBe(4);
      for (const symbol of IRISH) expect(await sim.world.retryGuard.isBlocked(symbol)).toBe(false);
      expect(sim.world.retryGuard.recorded).toEqual([]);
      // Primer arranque: 4 atendidas y 2 rechazadas (el quinto ETF, en `backfill` y en `daily-sync`:
      // el rechazo corta el job y los tres siguientes ni se piden). Los arranques siguientes solo
      // repiten esas 2 peticiones rechazadas, que no cuestan cupo ni suman fallos al freno.
      expect(perBoot).toEqual([6, 2, 2]);

      // Al día siguiente hay cupo: ningún ETF quedó frenado y los ocho se piden y se escriben.
      sim.av.quota = undefined;
      const next = await sim.restart(NEXT_DAY);

      expect(next.requests).toBe(8);
      expect(new Set(sim.world.sink.symbols)).toEqual(new Set(IRISH));
      for (const symbol of IRISH) {
        expect(sim.world.candles.count('1d', symbol)).toBeGreaterThan(0);
      }
    });
  });

  describe('la consulta programada de las 07:00 UTC', () => {
    const NEXT_DAY_07 = new Date('2026-12-01T07:00:00Z');

    it('intenta el ETF frenado aunque los arranques no lo pidan, y la cuota del día aguanta', async () => {
      const sim = await createSimulation('transient');
      for (let i = 0; i < 5; i++) await sim.restart(new Date(START.getTime() + i * MINUTE));
      const before = sim.av.requests.length;
      sim.world.setNow(NEXT_DAY_07);
      const handlers = sim.createHandlers(new AlphaVantageSim(sim.world.provider, sim.av));

      await runWithRetries(() => handlers['daily-sync'].run({ scope: 'irish', force: true }));

      // Pide los 8 (una petición cada uno; sin el roto, con éxito parcial no hay reintentos del job) y
      // el roto sigue frenado para los arranques.
      expect(sim.av.requests.length - before).toBe(8);
      expect(sim.requestsOf(BROKEN)).toBe(3 + 1);
      expect(await sim.world.retryGuard.isBlocked(BROKEN)).toBe(true);
    });

    it('un éxito de la programada deja el freno limpio y los arranques vuelven a incluirlo', async () => {
      const sim = await createSimulation('definitive');
      for (let i = 0; i < 3; i++) await sim.restart(new Date(START.getTime() + i * MINUTE));
      expect(await sim.world.retryGuard.isBlocked(BROKEN)).toBe(true);
      sim.av.broken.clear(); // el proveedor ya lo sirve
      sim.world.setNow(NEXT_DAY_07);
      const handlers = sim.createHandlers(new AlphaVantageSim(sim.world.provider, sim.av));

      await handlers['daily-sync'].run({ scope: 'irish', force: true });

      expect(await sim.world.retryGuard.isBlocked(BROKEN)).toBe(false);
      expect(sim.world.candles.count('1d', BROKEN)).toBeGreaterThan(0);
      expect(sim.world.sink.symbols).toContain(BROKEN);
    });
  });
});

describe('un ETF irlandés nuevo en la lista curada, que aún no existe en la BD', () => {
  beforeAll(() => {
    Logger.overrideLogger(false);
  });

  const NEW_ETF = 'EXUS.DE';
  const LIVE = { MARKET_DATA_PROVIDER: 'live', ALPHA_VANTAGE_API_KEY: 'av-clave' };
  const LATER = new Date(START.getTime() + 5 * MINUTE);

  /** Simula la BD de antes del cambio: los demás ETF con velas y cotización de hoy, y el nuevo sin fila. */
  async function dbWithoutNewEtf(extraEnv: Record<string, string>) {
    const sim = await createSimulation(undefined, extraEnv);
    expect((await sim.restart(START)).requests).toBe(IRISH.length); // carga inicial de los 8
    const id = sim.world.instruments.idOf(NEW_ETF);
    sim.world.instruments.rows.delete(NEW_ETF);
    sim.world.candles.candles['1d'].delete(id);
    sim.world.quotes.quotes.delete(id);
    sim.av.requests.length = 0;
    return sim;
  }

  it('con Alpha Vantage al reiniciar se crea sin red y se pide UNA sola vez (la serie), no los 8', async () => {
    const sim = await dbWithoutNewEtf(LIVE);

    const boot = await sim.restart(LATER);

    expect(boot.requests).toBe(1);
    expect(sim.av.requests).toEqual([NEW_ETF]);
    expect(sim.world.instruments.rows.get(NEW_ETF)).toMatchObject({
      isTracked: true,
      isActive: true,
    });
    // Tiene histórico y cotización: ya no hay que esperar a las 06:00 ni a las 07:00 UTC de mañana.
    expect(sim.world.candles.count('1d', NEW_ETF)).toBeGreaterThan(0);
    expect(sim.world.sink.symbols).toContain(NEW_ETF);
    // El jobs encolados: la carga del histórico y la cotización de ese ETF solamente.
    expect(boot.queue.added.map((job) => job.name)).toEqual([
      'backfill',
      'daily-sync',
      'quotes-poll',
    ]);
    expect(boot.queue.added[1]?.data).toEqual({ scope: 'irish', symbols: [NEW_ETF] });
  });

  it('el reinicio siguiente ya no pide nada', async () => {
    const sim = await dbWithoutNewEtf(LIVE);
    await sim.restart(LATER);

    const again = await sim.restart(new Date(LATER.getTime() + MINUTE));

    expect(again.requests).toBe(0);
    expect(again.queue.added.map((job) => job.name)).toEqual(['backfill', 'quotes-poll']);
  });

  it.each([
    ['con el mock', {}],
    ['con Alpha Vantage sin clave', { MARKET_DATA_PROVIDER: 'live' }],
  ])(
    '%s no crea nada ni pide nada: el ETF espera al catálogo de las 06:00 UTC',
    async (_name, extra) => {
      const sim = await dbWithoutNewEtf(extra);

      const boot = await sim.restart(LATER);

      expect(boot.requests).toBe(0);
      expect(sim.world.instruments.rows.has(NEW_ETF)).toBe(false);
      expect(boot.queue.added.map((job) => job.name)).toEqual(['backfill', 'quotes-poll']);
    },
  );
});
