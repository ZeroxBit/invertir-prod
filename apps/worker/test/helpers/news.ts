import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  FinnhubClient,
  type FinnhubNewsArticle,
  type FinnhubNewsCategory,
  type FinnhubNewsRange,
} from '@invertir/fundamentals';
import type {
  InstrumentType,
  NewsArticleCategory,
  NewsFeedCategory,
  NewsStatus,
} from '@invertir/shared';

import type { NewsLoadData } from '../../src/constants';
import { isValidNewsArticle } from '../../src/news/articles';
import type { NewsQueuePort } from '../../src/news/queue-port';
import type { NewsSource } from '../../src/news/sources';
import type {
  FailedClose,
  InstrumentRef,
  NewsFeedRow,
  NewsStatusRow,
  NewsStore,
  SaveResult,
} from '../../src/news/store';

/** Clave falsa de Finnhub; los tests comprueban que no sale en ningún log. */
export const NEWS_TEST_API_KEY = 'fh_test_NEWS_SECRET_key_91c4';

/** Reloj de los tests de noticias (el de las fixtures es de diciembre de 2026). */
export const NEWS_NOW = new Date('2026-12-07T12:00:00.000Z');

/** Una noticia ya limpia, con valores por defecto válidos. */
export function article(
  providerId: number,
  overrides: Partial<FinnhubNewsArticle> = {},
): FinnhubNewsArticle {
  return {
    providerId,
    headline: `Titular ${providerId}`,
    summary: `Resumen de la noticia ${providerId}.`,
    source: 'Example Wire',
    url: `https://news.example.com/articulo/${providerId}`,
    publishedAt: new Date(NEWS_NOW.getTime() - providerId * 60_000),
    ...overrides,
  };
}

/** `count` noticias consecutivas a partir de `first`. */
export function articles(first: number, count: number): FinnhubNewsArticle[] {
  return Array.from({ length: count }, (_, index) => article(first + index));
}

// ---------------------------------------------------------------------------------------------
// Fuente falsa
// ---------------------------------------------------------------------------------------------

/** Respuesta programada de una petición: las noticias o el error que lanza. */
export type NewsResponse = FinnhubNewsArticle[] | Error;

/**
 * `NewsSource` programable. Cada categoría o símbolo tiene una lista de respuestas que se consumen en
 * orden (la última se repite); sin programar responde con una lista vacía.
 */
export class FakeNewsSource implements NewsSource {
  readonly marketCalls: FinnhubNewsCategory[] = [];
  readonly companyCalls: Array<{ symbol: string; range: FinnhubNewsRange }> = [];
  /** Se ejecuta en cada petición de empresa, antes de responder (simula lo que pase durante la descarga). */
  onCompanyCall: ((symbol: string) => void | Promise<void>) | undefined;
  private readonly market = new Map<string, NewsResponse[]>();
  private readonly company = new Map<string, NewsResponse[]>();

  setMarket(category: FinnhubNewsCategory, ...responses: NewsResponse[]): this {
    this.market.set(category, responses);
    return this;
  }

  setCompany(symbol: string, ...responses: NewsResponse[]): this {
    this.company.set(symbol, responses);
    return this;
  }

  /** Peticiones de una categoría. */
  marketCallsOf(category: FinnhubNewsCategory): number {
    return this.marketCalls.filter((item) => item === category).length;
  }

  /** Peticiones de un símbolo. */
  companyCallsOf(symbol: string): number {
    return this.companyCalls.filter((item) => item.symbol === symbol).length;
  }

  async getMarketNews(category: FinnhubNewsCategory): Promise<FinnhubNewsArticle[]> {
    this.marketCalls.push(category);
    return this.next(this.market.get(category), this.marketCallsOf(category));
  }

  async getCompanyNews(symbol: string, range: FinnhubNewsRange): Promise<FinnhubNewsArticle[]> {
    this.companyCalls.push({ symbol, range });
    await this.onCompanyCall?.(symbol);
    return this.next(this.company.get(symbol), this.companyCallsOf(symbol));
  }

  private next(responses: NewsResponse[] | undefined, call: number): FinnhubNewsArticle[] {
    if (!responses || responses.length === 0) return [];
    const response = responses[Math.min(call, responses.length) - 1] as NewsResponse;
    if (response instanceof Error) throw response;
    return response.map((item) => ({ ...item }));
  }
}

// ---------------------------------------------------------------------------------------------
// Cola falsa
// ---------------------------------------------------------------------------------------------

/** `NewsQueuePort` en memoria: un job por símbolo como mucho a la vez. */
export class FakeNewsQueue implements NewsQueuePort {
  readonly jobs: NewsLoadData[] = [];
  feedsPasses = 0;
  schedulers = 0;
  failWith: Error | undefined;
  /** Lo que ocurrió, en orden (`scheduler`, `pass`). */
  readonly events: string[] = [];

  async enqueueLoad(data: NewsLoadData): Promise<boolean> {
    if (this.failWith) throw this.failWith;
    if (this.jobs.some((job) => job.symbol === data.symbol)) return false;
    this.jobs.push(data);
    return true;
  }

  async enqueueFeedsPass(): Promise<boolean> {
    if (this.failWith) throw this.failWith;
    this.feedsPasses++;
    this.events.push('pass');
    return true;
  }

  async ensureFeedsScheduler(): Promise<void> {
    if (this.failWith) throw this.failWith;
    this.schedulers++;
    this.events.push('scheduler');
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

// ---------------------------------------------------------------------------------------------
// Almacén en memoria
// ---------------------------------------------------------------------------------------------

/** Una noticia guardada. */
export interface StoredArticle extends FinnhubNewsArticle {
  id: number;
  category: NewsArticleCategory;
}

/** `NewsStore` en memoria con la misma semántica que el de Prisma. */
export class FakeNewsStore implements NewsStore {
  readonly instruments = new Map<string, InstrumentRef>();
  readonly statuses = new Map<number, NewsStatusRow>();
  /** Estados por los que pasó cada valor, en orden. */
  readonly statusLog: Array<{ id: number; status: NewsStatus }> = [];
  readonly feeds = new Map<NewsFeedCategory, NewsFeedRow>();
  readonly feedLog: Array<{ category: NewsFeedCategory; status: NewsStatus }> = [];
  /** Noticias por `providerId`. */
  readonly articles = new Map<number, StoredArticle>();
  /** Enlaces `instrumentId:providerId`. */
  readonly links = new Set<string>();
  readonly saveCompanyCalls: Array<{ instrumentId: number; count: number }> = [];
  readonly saveFeedCalls: Array<{ category: NewsFeedCategory; count: number }> = [];
  failSaveWith: Error | undefined;
  failDeleteWith: Error | undefined;
  failCloseFeedWith: Error | undefined;
  failListWith: Error | undefined;
  private nextInstrumentId = 1;
  private nextArticleId = 1;
  now = NEWS_NOW;

  addInstrument(
    symbol: string,
    options: { type?: InstrumentType; isActive?: boolean } = {},
  ): InstrumentRef {
    const ref: InstrumentRef = {
      id: this.nextInstrumentId++,
      symbol,
      type: options.type ?? 'stock',
      isActive: options.isActive ?? true,
    };
    this.instruments.set(symbol, ref);
    return ref;
  }

  idOf(symbol: string): number {
    const ref = this.instruments.get(symbol);
    if (!ref) throw new Error(`Instrumento ${symbol} no existe en el fake`);
    return ref.id;
  }

  statusOf(symbol: string): NewsStatusRow | undefined {
    return this.statuses.get(this.idOf(symbol));
  }

  feedOf(category: NewsFeedCategory): NewsFeedRow | undefined {
    return this.feeds.get(category);
  }

  /** Escribe directamente una fila de estado (lo que haría la API al pedir la descarga). */
  setStatus(symbol: string, row: Partial<NewsStatusRow>): void {
    const id = this.idOf(symbol);
    this.statuses.set(id, {
      status: 'pending',
      message: null,
      requestedAt: null,
      fetchedAt: null,
      updatedAt: this.now,
      ...this.statuses.get(id),
      ...row,
    });
  }

  /** Escribe directamente una fila de una categoría general. */
  setFeed(category: NewsFeedCategory, row: Partial<NewsFeedRow>): void {
    this.feeds.set(category, {
      category,
      status: 'pending',
      message: null,
      fetchedAt: null,
      updatedAt: this.now,
      ...this.feeds.get(category),
      ...row,
    });
  }

  /** Símbolos de los valores enlazados con una noticia. */
  linkedSymbols(providerId: number): string[] {
    return [...this.instruments.values()]
      .filter((instrument) => this.links.has(`${instrument.id}:${providerId}`))
      .map((instrument) => instrument.symbol);
  }

  /** Noticias enlazadas con un valor. */
  articlesOf(symbol: string): StoredArticle[] {
    const id = this.idOf(symbol);
    return [...this.articles.values()].filter((item) => this.links.has(`${id}:${item.providerId}`));
  }

  private putStatus(id: number, patch: Partial<NewsStatusRow>, now: Date): void {
    const next: NewsStatusRow = {
      status: 'pending',
      message: null,
      requestedAt: null,
      fetchedAt: null,
      ...this.statuses.get(id),
      ...patch,
      updatedAt: now,
    };
    this.statuses.set(id, next);
    this.statusLog.push({ id, status: next.status });
  }

  private putFeed(category: NewsFeedCategory, patch: Partial<NewsFeedRow>, now: Date): void {
    const next: NewsFeedRow = {
      category,
      status: 'pending',
      message: null,
      fetchedAt: null,
      ...this.feeds.get(category),
      ...patch,
      updatedAt: now,
    };
    this.feeds.set(category, next);
    this.feedLog.push({ category, status: next.status });
  }

  /** Mismas reglas que el `INSERT ... ON CONFLICT` del almacén real. */
  private upsert(category: NewsArticleCategory, batch: readonly FinnhubNewsArticle[]): SaveResult {
    const result: SaveResult = { inserted: 0, promoted: 0, rejected: 0 };
    for (const item of batch) {
      if (!isValidNewsArticle(item)) {
        result.rejected++;
        continue;
      }
      const existing = this.articles.get(item.providerId);
      if (!existing) {
        this.articles.set(item.providerId, { ...item, id: this.nextArticleId++, category });
        result.inserted++;
      } else if (existing.category === 'company' && category !== 'company') {
        existing.category = category;
        result.promoted++;
      }
    }
    return result;
  }

  async findInstrument(symbol: string): Promise<InstrumentRef | undefined> {
    return this.instruments.get(symbol);
  }

  async getStatus(instrumentId: number): Promise<NewsStatusRow | undefined> {
    return this.statuses.get(instrumentId);
  }

  async markLoading(instrumentId: number, now: Date): Promise<void> {
    const current = this.statuses.get(instrumentId);
    if (current?.status === 'ready') return;
    this.putStatus(instrumentId, { status: 'loading', message: null }, now);
  }

  async saveCompanyNews(input: {
    instrumentId: number;
    articles: readonly FinnhubNewsArticle[];
    startedAt: Date;
    now: Date;
  }): Promise<SaveResult> {
    if (this.failSaveWith) throw this.failSaveWith;
    const { instrumentId, startedAt, now } = input;
    const result = this.upsert('company', input.articles);
    for (const item of input.articles) {
      if (this.articles.has(item.providerId)) this.links.add(`${instrumentId}:${item.providerId}`);
    }
    const current = this.statuses.get(instrumentId);
    this.putStatus(
      instrumentId,
      {
        status: 'ready',
        message: null,
        fetchedAt: now,
        requestedAt: clearedUnless(current?.requestedAt ?? null, startedAt),
      },
      now,
    );
    this.saveCompanyCalls.push({ instrumentId, count: input.articles.length });
    return result;
  }

  async closeCompany(
    instrumentId: number,
    close: FailedClose & { startedAt: Date },
  ): Promise<void> {
    const current = this.statuses.get(instrumentId);
    this.putStatus(
      instrumentId,
      {
        status: close.status,
        message: close.message,
        requestedAt: clearedUnless(current?.requestedAt ?? null, close.startedAt),
      },
      close.now,
    );
  }

  async listPending(): Promise<string[]> {
    if (this.failListWith) throw this.failListWith;
    return [...this.instruments.values()]
      .filter((item) => item.isActive && this.statuses.get(item.id)?.requestedAt != null)
      .map((item) => item.symbol);
  }

  async listStuckLoading(olderThan: Date): Promise<string[]> {
    if (this.failListWith) throw this.failListWith;
    return [...this.instruments.values()]
      .filter((item) => {
        const row = this.statuses.get(item.id);
        return (
          item.isActive &&
          row?.status === 'loading' &&
          row.updatedAt.getTime() <= olderThan.getTime()
        );
      })
      .map((item) => item.symbol);
  }

  async listFeeds(): Promise<NewsFeedRow[]> {
    return [...this.feeds.values()];
  }

  async markFeedLoading(category: NewsFeedCategory, now: Date): Promise<void> {
    if (this.feeds.get(category)?.status === 'ready') return;
    this.putFeed(category, { status: 'loading', message: null }, now);
  }

  async saveFeedNews(input: {
    category: NewsFeedCategory;
    articles: readonly FinnhubNewsArticle[];
    now: Date;
  }): Promise<SaveResult> {
    if (this.failSaveWith) throw this.failSaveWith;
    const result = this.upsert(input.category, input.articles);
    this.putFeed(
      input.category,
      { status: 'ready', message: null, fetchedAt: input.now },
      input.now,
    );
    this.saveFeedCalls.push({ category: input.category, count: input.articles.length });
    return result;
  }

  async closeFeed(category: NewsFeedCategory, close: FailedClose): Promise<void> {
    if (this.failCloseFeedWith) throw this.failCloseFeedWith;
    this.putFeed(category, { status: close.status, message: close.message }, close.now);
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    if (this.failDeleteWith) throw this.failDeleteWith;
    let deleted = 0;
    for (const item of [...this.articles.values()]) {
      if (item.publishedAt.getTime() >= cutoff.getTime()) continue;
      this.articles.delete(item.providerId);
      for (const link of [...this.links]) {
        if (link.endsWith(`:${item.providerId}`)) this.links.delete(link);
      }
      deleted++;
    }
    return deleted;
  }

  async markFeedsUnavailable(message: string, now: Date): Promise<void> {
    for (const category of ['general', 'crypto', 'forex', 'merger'] as const) {
      const current = this.feeds.get(category);
      if (current?.status === 'unavailable' && current.message === message) continue;
      this.putFeed(category, { status: 'unavailable', message }, now);
    }
  }

  async restoreUnavailable(
    message: string,
    now: Date,
  ): Promise<{ feeds: number; instruments: number }> {
    let feeds = 0;
    for (const row of this.feeds.values()) {
      if (row.status === 'unavailable' && row.message === message) {
        this.putFeed(row.category, { status: 'pending', message: null }, now);
        feeds++;
      }
    }
    let instruments = 0;
    for (const [id, row] of this.statuses) {
      if (row.status === 'unavailable' && row.message === message) {
        this.putStatus(id, { status: 'pending', message: null }, now);
        instruments++;
      }
    }
    return { feeds, instruments };
  }
}

/** `requested_at` a nulo salvo que sea posterior al inicio de la descarga. */
function clearedUnless(requestedAt: Date | null, startedAt: Date): Date | null {
  if (requestedAt === null) return null;
  return requestedAt.getTime() <= startedAt.getTime() ? null : requestedAt;
}

// ---------------------------------------------------------------------------------------------
// Cliente real de Finnhub con un `fetch` simulado
// ---------------------------------------------------------------------------------------------

const FIXTURES = resolve(__dirname, '../../../../packages/fundamentals/test/fixtures/finnhub');

/** Lee una fixture de Finnhub (datos reales recortados de `packages/fundamentals`). */
export function finnhubFixture<T = unknown>(name: string): T {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8')) as T;
}

/** Opciones del `fetch` simulado de noticias. */
export interface NewsStubOptions {
  /** Estado HTTP con el que falla cada ruta (`/news`, `/company-news`). */
  failStatus?: Partial<Record<'/news' | '/company-news', number>>;
  /**
   * Reloj del cliente (también el de su limitador de 50 peticiones por minuto: con uno fijo, la
   * petición 51 esperaría para siempre). Por defecto, {@link NEWS_NOW}.
   */
  now?: () => number;
}

/**
 * Cliente REAL de Finnhub (el mismo código que corre en producción: limpieza, validaciones, errores)
 * alimentado por las fixtures de noticias, sin red. Registra las peticiones. `responses` permite
 * cambiar lo que contesta una ruta con una clave (`/news?category=general`, `/company-news?symbol=AAPL`).
 */
export function createNewsStub(options: NewsStubOptions = {}) {
  const calls: string[] = [];
  const tokens = new Set<string>();
  const responses = new Map<string, unknown[] | (() => Response)>();
  const stub = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const key =
      path === '/news'
        ? `${path}?category=${url.searchParams.get('category')}`
        : `${path}?symbol=${url.searchParams.get('symbol')}`;
    calls.push(key);
    const token = new Headers(init?.headers).get('x-finnhub-token');
    if (token) tokens.add(token);
    const failure = options.failStatus?.[path as '/news' | '/company-news'];
    if (failure) return new Response('error', { status: failure });

    const programmed = responses.get(key);
    if (typeof programmed === 'function') return programmed();
    const body =
      programmed ??
      (path === '/news'
        ? readFixtureOrEmpty(`news_${url.searchParams.get('category')}`)
        : readFixtureOrEmpty(`company-news_${url.searchParams.get('symbol')}`));
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const client = new FinnhubClient({
    apiKey: NEWS_TEST_API_KEY,
    fetch: stub as typeof fetch,
    now: options.now ?? (() => NEWS_NOW.getTime()),
  });
  return {
    client,
    calls,
    tokens,
    /** Programa la respuesta de una ruta: una lista, o una función que devuelve la respuesta. */
    respond(key: string, response: unknown[] | (() => Response)): void {
      responses.set(key, response);
    },
  };
}

function readFixtureOrEmpty(name: string): unknown[] {
  try {
    return finnhubFixture<unknown[]>(name);
  } catch {
    return [];
  }
}
