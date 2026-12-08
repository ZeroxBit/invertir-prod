import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { FinnhubClient, SecClient, type NormalizedStatementRow } from '@invertir/fundamentals';
import type {
  CompanyProfile,
  EarningsReport,
  FinancialStatementRow,
  InstrumentType,
  RecommendationTrend,
} from '@invertir/shared';

import type { FundamentalsLoadData } from '../../src/constants';
import type { FundamentalsQueuePort } from '../../src/fundamentals/queue-port';
import type {
  FinnhubSaveInput,
  FundamentalsStore,
  InstrumentRef,
  SecSaveInput,
  StatusRow,
  StockToCheck,
} from '../../src/fundamentals/store';

/**
 * Las fixtures vienen de `packages/fundamentals/test/fixtures` (datos reales recortados de la SEC y
 * Finnhub): se leen desde allí, no se copian.
 */
const FIXTURES = resolve(__dirname, '../../../../packages/fundamentals/test/fixtures');

/** `User-Agent` falso con la forma que exige la SEC. Los tests comprueban que no sale en ningún log. */
export const TEST_USER_AGENT = 'Persona Prueba persona.prueba@ejemplo.invalid';
/** Clave falsa de Finnhub; los tests comprueban que no sale en ningún log. */
export const TEST_API_KEY = 'fh_test_SECRET_key_7d2e9b';

const cache = new Map<string, string>();

/** Lee una fixture como texto JSON (las de `companyfacts` están comprimidas en `.json.gz`). */
function fixtureText(folder: 'sec' | 'finnhub', name: string): string | undefined {
  const key = `${folder}/${name}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;
  const plain = join(FIXTURES, folder, `${name}.json`);
  let text: string;
  try {
    text = readFileSync(plain, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    try {
      text = gunzipSync(readFileSync(`${plain}.gz`)).toString('utf8');
    } catch (gzError) {
      if ((gzError as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw gzError;
    }
  }
  cache.set(key, text);
  return text;
}

export function fixture<T = unknown>(folder: 'sec' | 'finnhub', name: string): T {
  const text = fixtureText(folder, name);
  if (text === undefined) throw new Error(`No existe la fixture ${folder}/${name}`);
  return JSON.parse(text) as T;
}

const json = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { 'content-type': 'application/json' } });
const notFound = (): Response => new Response('Not found', { status: 404 });

/** Opciones del `fetch` simulado de la SEC. */
export interface SecStubOptions {
  /** Símbolos cuyas peticiones fallan con este estado HTTP (por ejemplo, 500). */
  failWith?: number;
  /** `User-Agent` esperado; se comprueba en cada petición. */
  userAgent?: string;
}

/** Cliente REAL de la SEC alimentado por las fixtures (sin red) y el registro de sus peticiones. */
export function createSecStub(options: SecStubOptions = {}) {
  const tickers = fixture<Record<string, { cik_str: number; ticker: string }>>(
    'sec',
    'company_tickers',
  );
  const nameByCik = new Map<string, string>();
  for (const row of Object.values(tickers)) {
    nameByCik.set(String(row.cik_str).padStart(10, '0'), row.ticker);
  }
  nameByCik.set('0000034088', 'XOM_anterior'); // CIK predecesor de ExxonMobil

  const calls: string[] = [];
  const userAgents = new Set<string>();
  const stub = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    calls.push(url.pathname);
    const headers = new Headers(init?.headers);
    const userAgent = headers.get('user-agent');
    if (userAgent) userAgents.add(userAgent);
    if (options.failWith) return new Response('error', { status: options.failWith });

    if (url.pathname.endsWith('company_tickers.json')) {
      return json(fixtureText('sec', 'company_tickers') as string);
    }
    const cik = /CIK(\d{10})\.json$/.exec(url.pathname)?.[1];
    const name = cik ? nameByCik.get(cik) : undefined;
    if (!name) return notFound();
    const body = url.pathname.includes('/companyfacts/')
      ? fixtureText('sec', `facts_${name}`)
      : fixtureText('sec', `submissions_${name}`);
    return body === undefined ? notFound() : json(body);
  };
  const client = new SecClient({
    userAgent: options.userAgent ?? TEST_USER_AGENT,
    fetch: stub as typeof fetch,
    minIntervalMs: 0,
    maxRetries: 0,
    sleep: async () => undefined,
  });
  return { client, calls, userAgents };
}

/** Opciones del `fetch` simulado de Finnhub. */
export interface FinnhubStubOptions {
  /** Rutas (`/stock/earnings`...) que fallan con 500. */
  failPaths?: readonly string[];
  /** Cuerpo de `/calendar/earnings` para probar la próxima fecha. */
  calendar?: unknown;
}

const FINNHUB_FIXTURES: Record<string, string> = {
  '/stock/profile2': 'profile2',
  '/stock/metric': 'metric',
  '/stock/earnings': 'earnings',
  '/calendar/earnings': 'calendar',
  '/stock/recommendation': 'recommendation',
};

/** Cliente REAL de Finnhub alimentado por las fixtures (AAPL y RIVN; el resto, vacío). */
export function createFinnhubStub(options: FinnhubStubOptions = {}) {
  const calls: string[] = [];
  const tokens = new Set<string>();
  const stub = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const path = url.pathname.replace(/^\/api\/v1/, '');
    calls.push(path);
    const token = new Headers(init?.headers).get('x-finnhub-token');
    if (token) tokens.add(token);
    if (options.failPaths?.includes(path)) return new Response('error', { status: 500 });

    if (path === '/calendar/earnings' && options.calendar !== undefined) {
      return json(JSON.stringify(options.calendar));
    }
    const kind = FINNHUB_FIXTURES[path];
    if (!kind) return notFound();
    const symbol = url.searchParams.get('symbol') ?? '';
    const body = fixtureText('finnhub', `${kind}_${symbol}`);
    if (body !== undefined) return json(body);
    // Sin fixture de este símbolo: respuestas vacías válidas.
    return json(
      kind === 'earnings' || kind === 'recommendation'
        ? '[]'
        : kind === 'calendar'
          ? '{"earningsCalendar":[]}'
          : '{}',
    );
  };
  const client = new FinnhubClient({ apiKey: TEST_API_KEY, fetch: stub as typeof fetch });
  return { client, calls, tokens };
}

// ---------------------------------------------------------------------------------------------
// Almacén en memoria
// ---------------------------------------------------------------------------------------------

/** Perfil guardado (SEC más Finnhub). */
export type StoredProfile = CompanyProfile;

/** `FundamentalsStore` en memoria con la misma semántica que el de Prisma. */
export class FakeFundamentalsStore implements FundamentalsStore {
  readonly instruments = new Map<
    string,
    InstrumentRef & { isTracked: boolean; favorite: boolean }
  >();
  readonly statuses = new Map<number, StatusRow>();
  /** Estados por los que pasó cada instrumento, en orden. */
  readonly statusLog: Array<{ id: number; status: string }> = [];
  readonly annual = new Map<number, NormalizedStatementRow[]>();
  readonly quarter = new Map<number, NormalizedStatementRow[]>();
  readonly profiles = new Map<number, StoredProfile>();
  readonly earnings = new Map<number, Map<string, EarningsReport>>();
  readonly recommendations = new Map<number, Map<string, RecommendationTrend>>();
  readonly saveSecCalls: SecSaveInput[] = [];
  readonly saveFinnhubCalls: FinnhubSaveInput[] = [];
  private nextId = 1;
  now = new Date('2026-12-07T12:00:00Z');

  addInstrument(
    symbol: string,
    options: {
      type?: InstrumentType;
      isActive?: boolean;
      isTracked?: boolean;
      favorite?: boolean;
    } = {},
  ): InstrumentRef {
    const ref = {
      id: this.nextId++,
      symbol,
      type: options.type ?? ('stock' as const),
      isActive: options.isActive ?? true,
      isTracked: options.isTracked ?? false,
      favorite: options.favorite ?? false,
    };
    this.instruments.set(symbol, ref);
    return ref;
  }

  idOf(symbol: string): number {
    const ref = this.instruments.get(symbol);
    if (!ref) throw new Error(`Instrumento ${symbol} no existe en el fake`);
    return ref.id;
  }

  /** Estado de un símbolo. */
  statusOf(symbol: string): StatusRow | undefined {
    return this.statuses.get(this.idOf(symbol));
  }

  /** Escribe directamente una fila de estado (lo que haría la API al pedir la carga). */
  setStatus(symbol: string, row: Partial<StatusRow> & { status?: StatusRow['status'] }): void {
    const id = this.idOf(symbol);
    const current = this.statuses.get(id);
    this.statuses.set(id, {
      status: 'pending',
      message: null,
      requestedAt: null,
      secFetchedAt: null,
      finnhubFetchedAt: null,
      lastFiledAt: null,
      updatedAt: this.now,
      ...current,
      ...row,
    });
  }

  private put(id: number, patch: Partial<StatusRow>, now: Date): void {
    const current = this.statuses.get(id);
    const next: StatusRow = {
      status: 'pending',
      message: null,
      requestedAt: null,
      secFetchedAt: null,
      finnhubFetchedAt: null,
      lastFiledAt: null,
      ...current,
      ...patch,
      updatedAt: now,
    };
    this.statuses.set(id, next);
    this.statusLog.push({ id, status: next.status });
  }

  async findInstrument(symbol: string): Promise<InstrumentRef | undefined> {
    return this.instruments.get(symbol);
  }

  async getStatus(instrumentId: number): Promise<StatusRow | undefined> {
    return this.statuses.get(instrumentId);
  }

  async markLoading(instrumentId: number, now: Date): Promise<void> {
    this.put(instrumentId, { status: 'loading', message: null }, now);
  }

  async finish(
    instrumentId: number,
    result: { status: 'unavailable' | 'error'; message: string; now: Date },
  ): Promise<void> {
    this.put(
      instrumentId,
      { status: result.status, message: result.message, secFetchedAt: result.now },
      result.now,
    );
  }

  async keepReady(instrumentId: number, now: Date): Promise<void> {
    const current = this.statuses.get(instrumentId);
    if (current) this.statuses.set(instrumentId, { ...current, requestedAt: null, updatedAt: now });
  }

  async saveSec(input: SecSaveInput): Promise<void> {
    this.saveSecCalls.push(input);
    this.annual.set(input.instrumentId, [...input.annual]);
    this.quarter.set(input.instrumentId, [...input.quarter]);
    const previous = this.profiles.get(input.instrumentId);
    this.profiles.set(input.instrumentId, {
      ...previous,
      ...input.profile,
      website: input.profile.website ?? previous?.website,
    } as StoredProfile);
    this.put(
      input.instrumentId,
      { status: 'ready', message: null, secFetchedAt: input.now, lastFiledAt: input.lastFiledAt },
      input.now,
    );
  }

  async loadQuarterRows(instrumentId: number): Promise<FinancialStatementRow[]> {
    return [...(this.quarter.get(instrumentId) ?? [])];
  }

  async saveFinnhub(input: FinnhubSaveInput): Promise<void> {
    this.saveFinnhubCalls.push(input);
    const profile = this.profiles.get(input.instrumentId);
    if (profile) {
      const { website, ...rest } = input.profile;
      Object.assign(profile, rest);
      if (website && !profile.website) profile.website = website;
    }
    const rows = this.earnings.get(input.instrumentId) ?? new Map<string, EarningsReport>();
    const key = (r: EarningsReport) => `${r.fiscalYear}-Q${r.fiscalQuarter}`;
    for (const report of input.earnings) rows.set(key(report), report);
    if (input.next !== undefined) {
      for (const [k, row] of [...rows]) {
        if (row.epsActual === null && (!input.next || k !== key(input.next))) rows.delete(k);
      }
      if (input.next) rows.set(key(input.next), input.next);
    }
    this.earnings.set(input.instrumentId, rows);
    const recs = this.recommendations.get(input.instrumentId) ?? new Map();
    for (const trend of input.recommendations) recs.set(trend.period, trend);
    this.recommendations.set(input.instrumentId, recs);
    if (input.fetched) {
      const status = this.statuses.get(input.instrumentId);
      if (status) this.statuses.set(input.instrumentId, { ...status, finnhubFetchedAt: input.now });
    }
  }

  async listPending(): Promise<string[]> {
    const symbols: string[] = [];
    for (const [symbol, ref] of this.instruments) {
      const row = this.statuses.get(ref.id);
      if (!ref.isActive || !row?.requestedAt) continue;
      if (!row.secFetchedAt || row.requestedAt.getTime() > row.secFetchedAt.getTime()) {
        symbols.push(symbol);
      }
    }
    return symbols;
  }

  async listStuckLoading(olderThan: Date): Promise<string[]> {
    const symbols: string[] = [];
    for (const [symbol, ref] of this.instruments) {
      const row = this.statuses.get(ref.id);
      if (
        ref.isActive &&
        row?.status === 'loading' &&
        row.updatedAt.getTime() < olderThan.getTime()
      ) {
        symbols.push(symbol);
      }
    }
    return symbols;
  }

  async listStocksToCheck(): Promise<StockToCheck[]> {
    return [...this.instruments.values()]
      .filter((ref) => ref.type === 'stock' && ref.isActive && (ref.isTracked || ref.favorite))
      .map((ref) => {
        const row = this.statuses.get(ref.id);
        return {
          id: ref.id,
          symbol: ref.symbol,
          status: row?.status ?? null,
          lastFiledAt: row?.lastFiledAt ?? null,
          secFetchedAt: row?.secFetchedAt ?? null,
        };
      });
  }
}

/** Cola falsa de fundamentales con la semántica del `jobId` por símbolo. */
export class FakeFundamentalsQueue implements FundamentalsQueuePort {
  readonly jobs: FundamentalsLoadData[] = [];
  dailyRegistered = 0;
  failWith: Error | undefined;

  async enqueueLoad(data: FundamentalsLoadData): Promise<boolean> {
    if (this.failWith) throw this.failWith;
    if (this.jobs.some((job) => job.symbol === data.symbol)) return false;
    this.jobs.push(data);
    return true;
  }

  async ensureDailyCheck(): Promise<void> {
    this.dailyRegistered++;
  }

  /** El worker termina el job de un símbolo: el `jobId` queda libre. */
  complete(symbol: string): void {
    const index = this.jobs.findIndex((job) => job.symbol === symbol);
    if (index >= 0) this.jobs.splice(index, 1);
  }

  get symbols(): string[] {
    return this.jobs.map((job) => job.symbol);
  }
}
