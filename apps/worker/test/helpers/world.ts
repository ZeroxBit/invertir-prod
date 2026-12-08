import { MarketDataError, MockMarketDataProvider } from '@invertir/market-data';

import {
  FakeCandleStore,
  FakeDailySyncMarker,
  FakeHistoryRetryGuard,
  FakeInstrumentStore,
  FakePortfolioStore,
  FakeQuoteStore,
  recordingLogger,
  RecordingQuoteSink,
  SpyProvider,
  type SpyProviderOptions,
} from './fakes';

/** Lunes 2026-11-30, 11:00 en Nueva York (EST): la sesión de EE.UU. está abierta. */
export const IN_SESSION = new Date('2026-11-30T16:00:00Z');

/**
 * Escenario para los tests de los handlers: proveedor mock con reloj ajustable, almacenes en
 * memoria y los símbolos indicados ya cargados y marcados como seguidos. `options` va al
 * {@link SpyProvider} (por ejemplo, `maxCandles` para los tests de backfill).
 */
export async function createWorld(
  tracked: string[],
  start: Date = IN_SESSION,
  options: SpyProviderOptions = {},
) {
  let current = start;
  const now = () => current;
  const provider = new SpyProvider(new MockMarketDataProvider({ now }), options);
  const instruments = new FakeInstrumentStore();
  const candles = new FakeCandleStore(instruments);
  const quotes = new FakeQuoteStore();
  const sink = new RecordingQuoteSink(quotes, now);
  const logger = recordingLogger();
  await instruments.upsertCatalog(await provider.listInstruments(), new Set(tracked));
  let stopping = false;
  /** Pares de divisas solo diarios que ven los handlers (los que da el seguimiento en producción). */
  const dailyOnly: string[] = [];
  /** Instrumentos con operaciones pasadas de los que solo se carga el histórico `1d`. */
  const historyOnly: string[] = [];
  const retryGuard = new FakeHistoryRetryGuard();
  /** Operaciones del portafolio: de ellas sale la fecha de la última operación de cada símbolo. */
  const portfolio = new FakePortfolioStore();
  /** Marca de cuándo terminó bien cada `daily-sync`. */
  const marker = new FakeDailySyncMarker();
  return {
    provider,
    instruments,
    candles,
    quotes,
    sink,
    logger,
    now,
    isStopping: () => stopping,
    dailyOnly,
    getDailyOnlySymbols: () => dailyOnly,
    historyOnly,
    getHistoryOnlySymbols: () => historyOnly,
    retryGuard,
    portfolio,
    marker,
    /** Mueve el reloj del mock y de los handlers. */
    setNow: (date: Date) => {
      current = date;
    },
    stop: () => {
      stopping = true;
    },
    /** Dependencias comunes de los handlers. */
    context: {
      logger,
      now,
      isStopping: () => stopping,
    },
  };
}

export const marketError = (code: ConstructorParameters<typeof MarketDataError>[0]) =>
  new MarketDataError(code, `fallo simulado (${code})`);

/** Escenario devuelto por {@link createWorld}. */
export type World = Awaited<ReturnType<typeof createWorld>>;

/**
 * Deja guardadas `count` velas diarias de `symbol` que terminan hace `daysAgo` días (como si el
 * símbolo se hubiera dejado de seguir entonces), con los precios multiplicados por `factor` (la
 * escala antigua si hubo un split después). Vacía el registro de llamadas al proveedor. Devuelve las
 * velas tal como las daba el proveedor entonces.
 */
export async function seedDailyHistory(
  world: World,
  symbol: string,
  options: { daysAgo: number; count: number; factor?: number },
) {
  const real = world.now();
  world.setNow(new Date(real.getTime() - options.daysAgo * 86_400_000));
  const history = await world.provider.getCandles(symbol, '1d', { limit: options.count });
  world.setNow(real);
  const factor = options.factor ?? 1;
  await world.candles.upsert(
    '1d',
    world.instruments.idOf(symbol),
    history.map((c) => ({
      ...c,
      open: c.open * factor,
      high: c.high * factor,
      low: c.low * factor,
      close: c.close * factor,
    })),
  );
  world.provider.calls.getCandles.length = 0;
  return history;
}
