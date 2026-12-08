import type {
  GetCandlesOptions,
  MarketDataProvider,
  MockMarketDataProvider,
} from '@invertir/market-data';
import type { DailyClose } from '@invertir/alerts';
import type {
  AlertCondition,
  AlertNotificationData,
  Candle,
  Instrument,
  InstrumentSummary,
  InstrumentType,
  NotificationItem,
  Quote,
  Timeframe,
} from '@invertir/shared';
import type { NotificationPublisher } from '../../src/alerts/notification-publisher';
import type {
  ActiveAlert,
  AlertEvaluationRecord,
  AlertEvaluationStore,
  AlertStore,
  AlertTrigger,
  StoredNotification,
  BackfillState,
  CandleStore,
  FavoriteStore,
  InstrumentStore,
  PortfolioStore,
  QuoteStore,
  TrackedInstrument,
} from '../../src/db/ports';
import { toCandleRows, type CandleInterval } from '../../src/db/sql';
import type { DailySyncScope, JobData, JobName } from '../../src/constants';
import type { CatalogKindStore } from '../../src/data-kind/catalog-kind';
import type { DataKind } from '../../src/data-kind/data-kind';
import type { DailySyncMarker } from '../../src/jobs/daily-sync-marker';
import type { JobQueuePort } from '../../src/jobs/queue-port';
import type { RepeatSpec } from '../../src/jobs/schedule';
import {
  HISTORY_RETRY_MAX_FAILURES,
  type HistoryRetryGuard,
} from '../../src/jobs/history-retry-guard';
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

  async listActiveBySymbols(symbols: readonly string[]): Promise<TrackedInstrument[]> {
    const wanted = new Set(symbols);
    return [...this.rows.values()]
      .filter((row) => row.isActive && wanted.has(row.symbol))
      .sort((a, b) => a.id - b.id)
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

  async backfillState(dailyOnlySymbols: readonly string[] = []): Promise<BackfillState[]> {
    const tracked = await this.instruments.listTracked();
    const trackedIds = new Set(tracked.map((instrument) => instrument.id));
    const dailyOnly = (await this.instruments.listActiveBySymbols(dailyOnlySymbols)).filter(
      (instrument) => !trackedIds.has(instrument.id),
    );
    const state = (instrument: TrackedInstrument, only: boolean): BackfillState => ({
      ...instrument,
      has1d: (this.candles['1d'].get(instrument.id)?.size ?? 0) > 0,
      last1d: this.lastTimeOf('1d', instrument.id),
      has1m: (this.candles['1m'].get(instrument.id)?.size ?? 0) > 0,
      dailyOnly: only,
    });
    return [
      ...tracked.map((instrument) => state(instrument, false)),
      ...dailyOnly.map((instrument) => state(instrument, true)),
    ].sort((a, b) => a.id - b.id);
  }

  private lastTimeOf(interval: CandleInterval, instrumentId: number): Date | null {
    const series = this.candles[interval].get(instrumentId);
    return series && series.size > 0 ? new Date(Math.max(...series.keys()) * 1000) : null;
  }

  async closesAt(instrumentId: number, times: readonly number[]): Promise<Map<number, number>> {
    const series = this.candles['1d'].get(instrumentId);
    const closes = new Map<number, number>();
    for (const time of times) {
      const candle = series?.get(time);
      if (candle) closes.set(time, candle.close);
    }
    return closes;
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
  /** Símbolos de los que `getCandles` devuelve una lista vacía (el proveedor no tiene datos). */
  emptyCandles = new Set<string>();
  /** Error que lanzará `getQuotes` (todos los símbolos). */
  quotesError: Error | undefined;
  /** Símbolos que `getQuotes` omite en lo que devuelve (el proveedor falló para ellos y siguió con el resto). */
  omittedQuotes = new Set<string>();
  /**
   * Error de `getQuotes` por símbolo, como el adaptador de Alpha Vantage: si TODOS los símbolos pedidos
   * fallan lanza el error del primero (con uno solo, el suyo); si fallan algunos, los omite.
   */
  quoteErrors = new Map<string, Error>();
  /**
   * Tras `calls` llamadas a `getQuotes` (contando las que ya hizo), las siguientes lanzan `error`: el
   * cupo diario o el límite de frecuencia que se acaban a mitad de una consulta.
   */
  quotesFailAfter: { calls: number; error: Error } | undefined;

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
    if (this.quotesFailAfter && this.calls.getQuotes.length > this.quotesFailAfter.calls) {
      throw this.quotesFailAfter.error;
    }
    const failing = symbols.filter((symbol) => this.quoteErrors.has(symbol));
    if (failing.length > 0 && failing.length === symbols.length) {
      throw this.quoteErrors.get(failing[0] as string);
    }
    const quotes = await this.inner.getQuotes(
      symbols.filter((symbol) => !failing.includes(symbol)),
    );
    return quotes.filter((quote) => !this.omittedQuotes.has(quote.symbol));
  }

  async getCandles(
    symbol: string,
    interval: Timeframe,
    opts?: GetCandlesOptions,
  ): Promise<Candle[]> {
    this.calls.getCandles.push({ symbol, interval, opts });
    const error = this.candleErrors.get(symbol);
    if (error) throw error;
    if (this.emptyCandles.has(symbol)) return [];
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

/** `PortfolioStore` en memoria: lo que se le asigne. */
export class FakePortfolioStore implements PortfolioStore {
  openPositions: string[] = [];
  currencies: string[] = [];
  /** Instrumentos activos con alguna operación (abierta o no). */
  transactionSymbols: string[] = [];
  /** Fecha de la última operación de cada instrumento activo con operaciones. */
  lastTrades = new Map<string, Date>();
  failWith: Error | undefined;

  async listOpenPositionSymbols(): Promise<string[]> {
    if (this.failWith) throw this.failWith;
    return [...this.openPositions];
  }

  async listTransactionCurrencies(): Promise<string[]> {
    if (this.failWith) throw this.failWith;
    return [...this.currencies];
  }

  async listTransactionSymbols(): Promise<string[]> {
    if (this.failWith) throw this.failWith;
    return [...this.transactionSymbols];
  }

  async lastTransactionDates(): Promise<Map<string, Date>> {
    if (this.failWith) throw this.failWith;
    return new Map(this.lastTrades);
  }
}

/**
 * `HistoryRetryGuard` en memoria, con la misma regla que el de Redis (3 fallos, o uno definitivo,
 * bloquean el símbolo). `expire` simula el paso de las 24 h.
 */
export class FakeHistoryRetryGuard implements HistoryRetryGuard {
  readonly failures = new Map<string, number>();
  /** Cada llamada a `recordFailure`, en orden. */
  readonly recorded: Array<{ symbol: string; permanent: boolean }> = [];

  async isBlocked(symbol: string): Promise<boolean> {
    return (this.failures.get(symbol) ?? 0) >= HISTORY_RETRY_MAX_FAILURES;
  }

  async recordFailure(symbol: string, permanent: boolean): Promise<void> {
    this.recorded.push({ symbol, permanent });
    this.failures.set(
      symbol,
      permanent ? HISTORY_RETRY_MAX_FAILURES : (this.failures.get(symbol) ?? 0) + 1,
    );
  }

  async recordSuccess(symbol: string): Promise<void> {
    this.failures.delete(symbol);
  }

  /** Pasan las 24 h: se olvidan los fallos. */
  expire(): void {
    this.failures.clear();
  }
}

/**
 * `DailySyncMarker` en memoria, con la misma regla que el de Redis: una marca de otro tipo de datos
 * (`mock` / `real`) cuenta como si no hubiera ninguna.
 */
export class FakeDailySyncMarker implements DailySyncMarker {
  readonly marks = new Map<DailySyncScope, { kind: DataKind; at: Date }>();
  /** Cada llamada a `record`, en orden. */
  readonly recorded: Array<{ scope: DailySyncScope; kind: DataKind; at: Date }> = [];

  async lastDone(scope: DailySyncScope, kind: DataKind): Promise<Date | undefined> {
    const mark = this.marks.get(scope);
    return mark?.kind === kind ? mark.at : undefined;
  }

  async record(scope: DailySyncScope, kind: DataKind, at: Date): Promise<void> {
    this.recorded.push({ scope, kind, at });
    this.marks.set(scope, { kind, at });
  }
}

/** `CatalogKindStore` en memoria: con qué tipo de datos terminó bien la última sincronización de catálogo. */
export class FakeCatalogKindStore implements CatalogKindStore {
  constructor(public kind: DataKind | undefined = undefined) {}
  /** Cada llamada a `record`, en orden. */
  readonly recorded: DataKind[] = [];

  async lastKind(): Promise<DataKind | undefined> {
    return this.kind;
  }

  async record(kind: DataKind): Promise<void> {
    this.recorded.push(kind);
    this.kind = kind;
  }
}

/** `AlertStore` en memoria: los símbolos con alerta activa que se le asignen. */
export class FakeAlertStore implements AlertStore {
  symbols: string[] = [];
  failWith: Error | undefined;

  async listActiveAlertSymbols(): Promise<string[]> {
    if (this.failWith) throw this.failWith;
    return [...this.symbols];
  }
}

/** Última evaluación de una alerta ya observada: anterior a cualquier cotización de los tests. */
export const OBSERVED_EARLIER = new Date('2026-11-27T00:00:00.000Z');

/** Una alerta del almacén falso, con sus campos de estado. */
export interface FakeAlertRow {
  id: number;
  instrumentId: number;
  condition: AlertCondition;
  status: 'active' | 'paused' | 'triggered';
  armed: boolean;
  armedAfterSession: string | null;
  lastEvaluatedAt: Date | null;
  lastValue: number | null;
  triggeredAt: Date | null;
  triggeredValue: number | null;
  /** Se incrementa en cada edición (como el `updated_at` que mueve la API). */
  version: number;
}

/**
 * `AlertEvaluationStore` en memoria con la MISMA semántica condicional que el SQL: una escritura solo
 * surte efecto si la alerta sigue `active`, con la versión, el armado y la última evaluación con los
 * que se leyó. Los métodos son asíncronos a propósito: dos evaluaciones a la vez se intercalan.
 */
export class FakeAlertEvaluationStore implements AlertEvaluationStore {
  readonly alerts = new Map<number, FakeAlertRow>();
  readonly notifications: Array<{
    id: number;
    alertId: number;
    instrumentId: number;
    data: AlertNotificationData;
    simulated: boolean;
    createdAt: Date;
  }> = [];
  /** Cierres diarios por instrumento, en orden ascendente. */
  readonly closes = new Map<number, DailyClose[]>();
  readonly closesQueries: Array<{ instrumentId: number; limit: number }> = [];
  /** Se ejecuta justo antes de cada escritura: permite simular que el usuario edita a mitad. */
  beforeWrite: ((alertId: number) => void | Promise<void>) | undefined;
  failListWith: Error | undefined;
  failClosesWith: Error | undefined;
  /** Errores que lanzará `recordEvaluation` o `trigger` para una alerta. */
  failWriteFor = new Map<number, Error>();
  private nextAlertId = 1;
  private nextNotificationId = 1;

  constructor(private readonly instruments: FakeInstrumentStore) {}

  /**
   * Añade una alerta activa y armada (salvo que se diga otra cosa) y devuelve su id. Por defecto ya
   * se observó antes (`lastEvaluatedAt` = {@link OBSERVED_EARLIER}, como la deja la API si al crearla
   * había cotización), así que dispara con la primera cotización nueva que cumpla. Para una alerta
   * que nunca se ha observado, pasar `lastEvaluatedAt: null`.
   */
  add(
    symbol: string,
    condition: AlertCondition,
    overrides: Partial<Omit<FakeAlertRow, 'id' | 'instrumentId' | 'condition'>> = {},
  ): number {
    const id = this.nextAlertId++;
    this.alerts.set(id, {
      id,
      instrumentId: this.instruments.idOf(symbol),
      condition,
      status: 'active',
      armed: true,
      armedAfterSession: null,
      lastEvaluatedAt: OBSERVED_EARLIER,
      lastValue: null,
      triggeredAt: null,
      triggeredValue: null,
      version: 1,
      ...overrides,
    });
    return id;
  }

  get(id: number): FakeAlertRow {
    const row = this.alerts.get(id);
    if (!row) throw new Error(`La alerta ${id} no existe en el fake`);
    return row;
  }

  /** Lo que haría la API al pausar, reactivar o cambiar la condición: toca la versión. */
  edit(id: number, changes: Partial<Pick<FakeAlertRow, 'status' | 'condition'>>): void {
    const row = this.get(id);
    Object.assign(row, changes, { version: row.version + 1 });
  }

  remove(id: number): void {
    this.alerts.delete(id);
  }

  async listActive(instrumentIds: readonly number[]): Promise<ActiveAlert[]> {
    await Promise.resolve();
    if (this.failListWith) throw this.failListWith;
    const rows = [...this.alerts.values()].filter(
      (row) => row.status === 'active' && instrumentIds.includes(row.instrumentId),
    );
    return rows.map((row) => {
      const instrument = [...this.instruments.rows.values()].find(
        (candidate) => candidate.id === row.instrumentId,
      ) as { symbol: string; type: InstrumentType };
      return {
        id: row.id,
        instrumentId: row.instrumentId,
        condition: row.condition,
        armed: row.armed,
        armedAfterSession: row.armedAfterSession,
        lastEvaluatedAt: row.lastEvaluatedAt,
        version: new Date(row.version),
        instrument: {
          symbol: instrument.symbol,
          name: `${instrument.symbol} Inc.`,
          currency: 'USD',
          type: instrument.type,
        },
      };
    });
  }

  async dailyCloses(instrumentId: number, limit: number): Promise<DailyClose[]> {
    await Promise.resolve();
    this.closesQueries.push({ instrumentId, limit });
    if (this.failClosesWith) throw this.failClosesWith;
    return (this.closes.get(instrumentId) ?? []).slice(-limit);
  }

  async recordEvaluation(alert: ActiveAlert, record: AlertEvaluationRecord): Promise<boolean> {
    await this.beforeWrite?.(alert.id);
    const failure = this.failWriteFor.get(alert.id);
    if (failure) throw failure;
    const row = this.unchanged(alert, record.at);
    if (!row) return false;
    row.lastValue = record.value;
    row.lastEvaluatedAt = record.at;
    row.armed = record.armed;
    row.armedAfterSession = record.armedAfterSession;
    return true;
  }

  async trigger(alert: ActiveAlert, trigger: AlertTrigger): Promise<StoredNotification | null> {
    await this.beforeWrite?.(alert.id);
    const failure = this.failWriteFor.get(alert.id);
    if (failure) throw failure;
    const row = this.unchanged(alert, trigger.at);
    if (!row) return null;
    row.status = 'triggered';
    row.triggeredAt = trigger.now;
    row.triggeredValue = trigger.value;
    row.lastValue = trigger.value;
    row.lastEvaluatedAt = trigger.at;
    row.armed = trigger.armed;
    row.armedAfterSession = trigger.armedAfterSession;
    row.version++;
    const notification = {
      id: this.nextNotificationId++,
      alertId: alert.id,
      instrumentId: alert.instrumentId,
      data: trigger.data,
      simulated: trigger.simulated,
      createdAt: trigger.now,
    };
    this.notifications.push(notification);
    return { id: notification.id, createdAt: notification.createdAt };
  }

  /** La fila si sigue como se leyó; si no, `undefined`. */
  private unchanged(alert: ActiveAlert, at: Date): FakeAlertRow | undefined {
    const row = this.alerts.get(alert.id);
    if (
      row === undefined ||
      row.status !== 'active' ||
      row.version !== alert.version.getTime() ||
      row.armed !== alert.armed ||
      row.armedAfterSession !== alert.armedAfterSession ||
      (row.lastEvaluatedAt !== null && row.lastEvaluatedAt.getTime() >= at.getTime())
    ) {
      return undefined;
    }
    return row;
  }
}

/** Publicador de avisos que apunta lo que recibe y puede fallar. */
export class FakeNotificationPublisher implements NotificationPublisher {
  readonly published: NotificationItem[] = [];
  failWith: Error | undefined;

  async publish(item: NotificationItem): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.published.push(item);
  }
}
