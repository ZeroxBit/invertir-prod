import { MarketDataError, MockMarketDataProvider } from '@invertir/market-data';

import {
  FakeCandleStore,
  FakeInstrumentStore,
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
  return {
    provider,
    instruments,
    candles,
    quotes,
    sink,
    logger,
    now,
    isStopping: () => stopping,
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
