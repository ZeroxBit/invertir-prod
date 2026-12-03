import type {
  GetCandlesOptions,
  MarketDataProvider,
  MockMarketDataProvider,
} from '@invertir/market-data';
import type {
  Candle,
  Instrument,
  InstrumentSummary,
  InstrumentType,
  Quote,
  Timeframe,
} from '@invertir/shared';
import type {
  BackfillState,
  CandleStore,
  FavoriteStore,
  InstrumentStore,
  QuoteStore,
  TrackedInstrument,
} from '../../src/db/ports';
import { toCandleRows, type CandleInterval } from '../../src/db/sql';
import type { JobData, JobName } from '../../src/constants';
import type { JobQueuePort } from '../../src/jobs/queue-port';
import type { RepeatSpec } from '../../src/jobs/schedule';
import type { JobLogger } from '../../src/jobs/types';
import type { QuoteSink, RedisLike, RedisPipelineLike } from '../../src/jobs/quote-sink';

/** Logger que guarda los mensajes para poder comprobarlos. */
export interface RecordingLogger extends JobLogger {
  messages: { level: 'debug' | 'log' | 'warn' | 'error'; message: string }[];
  text(level?: 'debug' | 'log' | 'warn' | 'error'): string;
}

export function recordingLogger(): RecordingLogger {
  const messages: RecordingLogger['messages'] = [];
  const at = (level: 'debug' | 'log' | 'warn' | 'error') => (message: string) => {
    messages.push({ level, message });
  };
  return {
    messages,
    debug: at('debug'),
    log: at('log'),
    warn: at('warn'),
    error: at('error'),
    text: (level) =>
      messages
        .filter((m) => level === undefined || m.level === level)
        .map((m) => m.message)
        .join('\n'),
  };
}

interface StoredInstrument {
  id: number;
  symbol: string;
  type: InstrumentType;
  isActive: boolean;
  isTracked: boolean;
  updatedAt: Date;
}

/** `InstrumentStore` en memoria. */
export class FakeInstrumentStore implements InstrumentStore {
  readonly rows = new Map<string, StoredInstrument>();
  private nextId = 1;
  now = new Date('2026-11-30T12:00:00Z');

  /** Precarga instrumentos activos (para probar el catálogo previo). */
  seed(
    instruments: ReadonlyArray<{
      symbol: string;
      type?: InstrumentType;
      isTracked?: boolean;
      isActive?: boolean;
      updatedAt?: Date;
    }>,
  ): void {
    for (const instrument of instruments) {
      this.rows.set(instrument.symbol, {
        id: this.nextId++,
        symbol: instrument.symbol,
        type: instrument.type ?? 'stock',
        isActive: instrument.isActive ?? true,
        isTracked: instrument.isTracked ?? false,
        updatedAt: instrument.updatedAt ?? this.now,
      });
    }
  }

  idOf(symbol: string): number {
    const row = this.rows.get(symbol);
    if (!row) throw new Error(`Instrumento ${symbol} no existe en el fake`);
    return row.id;
  }

  async countAll(): Promise<number> {
    return this.rows.size;
  }

  async countActive(): Promise<number> {
    return [...this.rows.values()].filter((row) => row.isActive).length;
  }

  async lastUpdatedAt(): Promise<Date | null> {
    const times = [...this.rows.values()].map((row) => row.updatedAt.getTime());
    return times.length === 0 ? null : new Date(Math.max(...times));
  }

  async upsertCatalog(
    instruments: readonly Instrument[],
    tracked: ReadonlySet<string>,
  ): Promise<number> {
    for (const instrument of instruments) {
      const existing = this.rows.get(instrument.symbol);
      this.rows.set(instrument.symbol, {
        id: existing?.id ?? this.nextId++,
        symbol: instrument.symbol,
        type: instrument.type,
        isActive: true,
        isTracked: tracked.has(instrument.symbol),
        updatedAt: this.now,
      });
    }
    return instruments.length;
  }

  async syncTrackedFlags(tracked: readonly string[]): Promise<number> {
    const wanted = new Set(tracked);
    let changed = 0;
    for (const row of this.rows.values()) {
      if (row.isTracked !== wanted.has(row.symbol)) {
        row.isTracked = wanted.has(row.symbol);
        changed++;
      }
    }
    return changed;
  }

  async deactivateMissing(keep: readonly string[]): Promise<number> {
    const kept = new Set(keep);
    let changed = 0;
    for (const row of this.rows.values()) {
      if (row.isActive && !kept.has(row.symbol)) {
        row.isActive = false;
        changed++;
      }
    }
    return changed;
  }

  async listTracked(): Promise<TrackedInstrument[]> {
    return [...this.rows.values()]
      .filter((row) => row.isTracked && row.isActive)
      .map(({ id, symbol, type }) => ({ id, symbol, type }));
  }
}

/** `CandleStore` en memoria, apoyado en un `FakeInstrumentStore`. */
export class FakeCandleStore implements CandleStore {
  readonly candles: Record<CandleInterval, Map<number, Map<number, Candle>>> = {
    '1m': new Map(),
    '1d': new Map(),
  };
  readonly upserts: Array<{ interval: CandleInterval; instrumentId: number; count: number }> = [];

  constructor(private readonly instruments: FakeInstrumentStore) {}

  async upsert(
    interval: CandleInterval,
    instrumentId: number,
    candles: readonly Candle[],
  ): Promise<number> {
    const { rows } = toCandleRows(candles);
    const series = this.candles[interval].get(instrumentId) ?? new Map<number, Candle>();
    for (const row of rows) series.set(row.time, row);
    this.candles[interval].set(instrumentId, series);
    this.upserts.push({ interval, instrumentId, count: rows.length });
    return rows.length;
  }

  /** Cuenta las velas guardadas de un símbolo. */
  count(interval: CandleInterval, symbol: string): number {
    return this.candles[interval].get(this.instruments.idOf(symbol))?.size ?? 0;
  }

  /** Último `time` (segundos) guardado de un símbolo. */
  lastTime(interval: CandleInterval, symbol: string): number | undefined {
    const series = this.candles[interval].get(this.instruments.idOf(symbol));
    return series && series.size > 0 ? Math.max(...series.keys()) : undefined;
  }

  async backfillState(): Promise<BackfillState[]> {
    return (await this.instruments.listTracked()).map((instrument) => ({
      ...instrument,
      has1d: (this.candles['1d'].get(instrument.id)?.size ?? 0) > 0,
      has1m: (this.candles['1m'].get(instrument.id)?.size ?? 0) > 0,
    }));
  }

  async lastTimes(
    interval: CandleInterval,
    instrumentIds: readonly number[],
  ): Promise<Map<number, Date>> {
    const times = new Map<number, Date>();
    for (const id of instrumentIds) {
      const series = this.candles[interval].get(id);
      if (series && series.size > 0) times.set(id, new Date(Math.max(...series.keys()) * 1000));
    }
    return times;
  }
}

/** `QuoteStore` en memoria. */
export class FakeQuoteStore implements QuoteStore {
  readonly quotes = new Map<number, { quote: Quote; writtenAt: Date }>();

  async upsertMany(
    quotes: readonly Quote[],
    idBySymbol: ReadonlyMap<string, number>,
    now: Date,
  ): Promise<number> {
    let written = 0;
    for (const quote of quotes) {
      const id = idBySymbol.get(quote.symbol);
      if (id === undefined) continue;
      this.quotes.set(id, { quote, writtenAt: now });
      written++;
    }
    return written;
  }

  async writtenAt(instrumentIds: readonly number[]): Promise<Map<number, Date>> {
    const result = new Map<number, Date>();
    for (const id of instrumentIds) {
      const stored = this.quotes.get(id);
      if (stored) result.set(id, stored.writtenAt);
    }
    return result;
  }
}

/**
 * `QuoteSink` que apunta lo que recibe y, si se le da un almacén y un reloj, lo guarda como lo haría
 * el sink real en `quotes_latest` (para probar lo que depende de cuándo se escribió una cotización).
 */
export class RecordingQuoteSink implements QuoteSink {
  readonly written: Quote[][] = [];

  constructor(
    private readonly store?: FakeQuoteStore,
    private readonly now?: () => Date,
  ) {}

  async write(quotes: readonly Quote[], idBySymbol?: ReadonlyMap<string, number>): Promise<number> {
    this.written.push([...quotes]);
    if (this.store && this.now && idBySymbol) {
      await this.store.upsertMany(quotes, idBySymbol, this.now());
    }
    return quotes.length;
  }

  get symbols(): string[] {
    return this.written.flat().map((quote) => quote.symbol);
  }
}

/** Redis falso: guarda los comandos del pipeline en orden. */
export class FakeRedis implements RedisLike {
  readonly commands: string[][] = [];
  failWith: Error | undefined;

  pipeline(): RedisPipelineLike {
    const pipeline: RedisPipelineLike = {
      set: (key, value, mode, seconds) => {
        this.commands.push(['SET', key, value, mode, String(seconds)]);
        return pipeline;
      },
      publish: (channel, message) => {
        this.commands.push(['PUBLISH', channel, message]);
        return pipeline;
      },
      exec: async () =>
        this.commands.map((): [Error | null, unknown] => [this.failWith ?? null, 'OK']),
    };
    return pipeline;
  }
}

/** Llamadas que recibe un proveedor espía. */
export interface ProviderCalls {
  getQuotes: string[][];
  getCandles: Array<{ symbol: string; interval: Timeframe; opts: GetCandlesOptions | undefined }>;
}

/** Opciones de {@link SpyProvider}. */
export interface SpyProviderOptions {
  /**
   * Recorta a este número los `limit` explícitos mayores (el 5000 del backfill) al delegar en el
   * proveedor interno; `calls` sigue apuntando el `limit` que pidió el handler. Es para los tests
   * que comprueban QUÉ se pide (símbolos, intervalos, `limit`) y que lo recibido se guarda, no
   * cuánto tarda el mock en generar 5000 velas por símbolo: con la máquina cargada eso pasaba del
   * timeout de 5 s. El volumen completo se comprueba en los tests de integración.
   */
  maxCandles?: number;
}

/** Proveedor que delega en otro y apunta las llamadas; permite inyectar fallos por símbolo. */
export class SpyProvider implements MarketDataProvider {
  readonly name: string;
  readonly calls: ProviderCalls = { getQuotes: [], getCandles: [] };
  /** Error que lanzará `getCandles` para un símbolo. */
  candleErrors = new Map<string, Error>();
  /** Error que lanzará `getQuotes` (todos los símbolos). */
  quotesError: Error | undefined;

  constructor(
    private readonly inner: MarketDataProvider | MockMarketDataProvider,
    private readonly options: SpyProviderOptions = {},
  ) {
    this.name = inner.name;
  }

  listInstruments(): Promise<Instrument[]> {
    return this.inner.listInstruments();
  }

  searchInstruments(query: string, limit?: number): Promise<InstrumentSummary[]> {
    return this.inner.searchInstruments(query, limit);
  }

  async getQuotes(symbols: string[]): Promise<Quote[]> {
    this.calls.getQuotes.push([...symbols]);
    if (this.quotesError) throw this.quotesError;
    return this.inner.getQuotes(symbols);
  }

  async getCandles(
    symbol: string,
    interval: Timeframe,
    opts?: GetCandlesOptions,
  ): Promise<Candle[]> {
    this.calls.getCandles.push({ symbol, interval, opts });
    const error = this.candleErrors.get(symbol);
    if (error) throw error;
    return this.inner.getCandles(symbol, interval, this.capped(opts));
  }

  /** Las opciones que recibe el proveedor interno: el `limit` explícito, recortado a `maxCandles`. */
  private capped(opts: GetCandlesOptions | undefined): GetCandlesOptions | undefined {
    const max = this.options.maxCandles;
    if (max === undefined || opts?.limit === undefined || opts.limit <= max) return opts;
    return { ...opts, limit: max };
  }
}

/** Cola falsa: apunta los jobs periódicos registrados y los jobs encolados, en orden. */
export class FakeQueue implements JobQueuePort {
  readonly schedulers: Array<{
    id: string;
    repeat: RepeatSpec;
    template: { name: JobName; data?: JobData };
  }> = [];
  readonly added: Array<{ name: JobName; data: JobData | undefined }> = [];

  async ensureScheduler(
    id: string,
    repeat: RepeatSpec,
    template: { name: JobName; data?: JobData },
  ): Promise<void> {
    this.schedulers.push({ id, repeat, template });
  }

  async add(name: JobName, data?: JobData): Promise<void> {
    this.added.push({ name, data });
  }

  get addedNames(): JobName[] {
    return this.added.map((job) => job.name);
  }
}

/** `FavoriteStore` en memoria: los favoritos que se le asignen, en orden. */
export class FakeFavoriteStore implements FavoriteStore {
  favorites: string[] = [];
  failWith: Error | undefined;

  async listFavoriteSymbols(): Promise<string[]> {
    if (this.failWith) throw this.failWith;
    return [...this.favorites];
  }
}

/** Redis falso para el servicio de seguimiento y el latido: guarda los `SET` con su vida. */
export class FakeSetRedis {
  readonly values = new Map<string, { value: string; ttl: number }>();
  readonly sets: Array<{ key: string; value: string; ttl: number }> = [];
  failWith: Error | undefined;

  async set(key: string, value: string, _mode: 'EX', ttl: number): Promise<string> {
    if (this.failWith) throw this.failWith;
    this.values.set(key, { value, ttl });
    this.sets.push({ key, value, ttl });
    return 'OK';
  }
}
