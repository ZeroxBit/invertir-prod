import {
  NEWS_DEFAULT_LIMIT,
  NEWS_MAX_LIMIT,
  NEWS_REQUEST_CHANNEL,
  type ApiErrorBody,
  type InstrumentNewsResponse,
  type NewsItem,
  type NewsRequest,
  type NewsResponse,
  type NewsStatus,
} from '@invertir/shared';
import type { NewsCategory, Prisma } from '@prisma/client';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { NOW } from './seed';
import { sleep, startTestApi, testChannel, type TestApi } from './harness';
import { TEST_REDIS_URL } from './test-db';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

/** Las cuatro categorías generales en el orden de la API. */
const FEEDS = ['general', 'crypto', 'forex', 'merger'] as const;

describe('Noticias (integración: API real + PostgreSQL + Redis)', () => {
  let api: TestApi;
  let providerSeq = 1000;
  let watcher: Redis;
  /** Avisos que llegan a los canales de solicitudes (con y sin sufijo), solo los de esta API. */
  const suffixed: NewsRequest[] = [];
  const plain: NewsRequest[] = [];
  let sentinels = 0;
  const SENTINEL = 'news-request:fin';

  const get = (path: string) => request(api.baseUrl).get(`/api/v1${path}`);
  const news = async (query = ''): Promise<NewsResponse> =>
    (await get(`/news${query}`).expect(200)).body as NewsResponse;
  const forInstrument = async (symbol: string, query = ''): Promise<InstrumentNewsResponse> =>
    (await get(`/instruments/${encodeURIComponent(symbol)}/news${query}`).expect(200))
      .body as InstrumentNewsResponse;

  async function waitUntil(condition: () => boolean, timeoutMs = 3000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() > deadline) throw new Error('Tiempo de espera agotado');
      await sleep(10);
    }
  }

  /**
   * Espera a que lleguen al observador los avisos que la API ya publicó: publica un mensaje de
   * control DESPUÉS de la respuesta y espera a verlo. Redis entrega en orden, así que todo lo
   * publicado antes ya está en las listas (sin esperas fijas).
   */
  async function settle(): Promise<void> {
    const before = sentinels;
    await api.redis.publish(SENTINEL, 'fin');
    await waitUntil(() => sentinels > before);
  }

  const idOf = async (symbol: string): Promise<number> =>
    (await api.prisma.instrument.findUniqueOrThrow({ where: { symbol } })).id;

  /** Crea noticias y devuelve sus `id`, en el orden dado. */
  async function insertArticles(
    rows: Array<{
      publishedAt: Date;
      category?: NewsCategory;
      headline?: string;
      summary?: string | null;
    }>,
  ): Promise<number[]> {
    const created = await api.prisma.newsArticle.createManyAndReturn({
      data: rows.map((row): Prisma.NewsArticleCreateManyInput => {
        providerSeq += 1;
        return {
          providerId: providerSeq,
          category: row.category ?? 'general',
          headline: row.headline ?? `Titular ${providerSeq}`,
          summary: row.summary ?? null,
          source: 'Reuters',
          url: `https://finnhub.io/api/news?id=${providerSeq}`,
          publishedAt: row.publishedAt,
        };
      }),
      select: { id: true },
    });
    return created.map((row) => row.id);
  }

  async function link(symbol: string, articleIds: number[]): Promise<void> {
    const instrumentId = await idOf(symbol);
    await api.prisma.newsInstrument.createMany({
      data: articleIds.map((articleId) => ({ instrumentId, articleId })),
    });
  }

  const setFeed = (
    category: NewsCategory,
    status: NewsStatus,
    overrides: { message?: string | null; fetchedAt?: Date | null; updatedAt?: Date } = {},
  ) =>
    api.prisma.newsFeed.create({
      data: {
        category,
        status,
        message: null,
        fetchedAt: null,
        updatedAt: ago(MINUTE),
        ...overrides,
      },
    });

  async function setStatus(
    symbol: string,
    status: NewsStatus,
    overrides: {
      message?: string | null;
      requestedAt?: Date | null;
      fetchedAt?: Date | null;
      updatedAt?: Date;
    } = {},
  ) {
    return api.prisma.instrumentNewsStatus.create({
      data: {
        instrumentId: await idOf(symbol),
        status,
        message: null,
        requestedAt: null,
        fetchedAt: null,
        updatedAt: ago(MINUTE),
        ...overrides,
      },
    });
  }

  const statusOf = async (symbol: string) =>
    api.prisma.instrumentNewsStatus.findUnique({ where: { instrumentId: await idOf(symbol) } });

  /** Recorre todas las páginas de un listado con `limit` y devuelve las noticias en orden. */
  async function walk(
    path: (cursor: string | null) => Promise<{ items: NewsItem[]; nextCursor: string | null }>,
    between?: (pageNumber: number) => Promise<void>,
  ): Promise<{ ids: number[]; pages: number }> {
    const ids: number[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await path(cursor);
      pages += 1;
      ids.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      if (cursor !== null && between) await between(pages);
      expect(pages).toBeLessThan(100);
    } while (cursor !== null);
    return { ids, pages };
  }

  const clean = async () => {
    await api.prisma.newsArticle.deleteMany();
    await api.prisma.newsFeed.deleteMany();
    await api.prisma.instrumentNewsStatus.deleteMany();
  };

  beforeAll(async () => {
    api = await startTestApi();
    watcher = new Redis(TEST_REDIS_URL);
    watcher.on('message', (channel, message) => {
      if (channel === SENTINEL) {
        sentinels += 1;
        return;
      }
      const parsed = JSON.parse(message) as NewsRequest;
      // Los avisos de esta API llevan la hora del reloj de los tests (NOW); los de la app de
      // desarrollo, que comparte el servidor Redis, la real.
      if (parsed.at !== NOW.toISOString()) return;
      if (channel === NEWS_REQUEST_CHANNEL) plain.push(parsed);
      if (channel === testChannel(NEWS_REQUEST_CHANNEL)) suffixed.push(parsed);
    });
    await watcher.subscribe(NEWS_REQUEST_CHANNEL, testChannel(NEWS_REQUEST_CHANNEL), SENTINEL);
  });

  afterAll(async () => {
    await clean();
    watcher.disconnect();
    await api.stop();
  });

  beforeEach(async () => {
    await clean();
    suffixed.length = 0;
    plain.length = 0;
  });

  describe('GET /news', () => {
    it('devuelve las noticias de la más reciente a la más antigua, con el contrato y sin caché', async () => {
      const [old, recent] = await insertArticles([
        { publishedAt: ago(2 * DAY), headline: 'Antigua' },
        { publishedAt: ago(MINUTE), headline: 'Reciente', summary: 'Un resumen corto.' },
      ]);

      const response = await get('/news').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        items: [
          {
            id: recent,
            headline: 'Reciente',
            summary: 'Un resumen corto.',
            source: 'Reuters',
            url: expect.stringMatching(/^https:\/\/finnhub\.io\/api\/news\?id=\d+$/),
            publishedAt: ago(MINUTE).toISOString(),
            category: 'general',
          },
          expect.objectContaining({ id: old, headline: 'Antigua', summary: null }),
        ],
        nextCursor: null,
        state: { status: 'pending', message: null, updatedAt: null, refreshing: false },
      });
    });

    it('pagina TODAS las noticias sin saltos ni repetidas, con muchas de la misma hora', async () => {
      // 60 noticias en 4 horas distintas (15 por hora) y de varias categorías.
      const rows = Array.from({ length: 60 }, (_unused, index) => ({
        publishedAt: ago((index % 4) * 10 * MINUTE),
        category: FEEDS[index % FEEDS.length] as NewsCategory,
      }));
      const created = await insertArticles(rows);
      const expected = created
        .map((id, index) => ({
          id,
          t: (rows[index] as { publishedAt: Date }).publishedAt.getTime(),
        }))
        .sort((a, b) => b.t - a.t || b.id - a.id)
        .map((entry) => entry.id);

      const { ids, pages } = await walk(async (cursor) =>
        news(`?limit=7${cursor === null ? '' : `&cursor=${cursor}`}`),
      );

      expect(pages).toBe(Math.ceil(60 / 7));
      expect(ids).toEqual(expected);
      expect(new Set(ids).size).toBe(60);
    });

    it('un bloque de noticias con la MISMA hora más grande que la página no se salta ni se repite', async () => {
      const sameTime = ago(5 * MINUTE);
      const created = await insertArticles(
        Array.from({ length: 35 }, () => ({ publishedAt: sameTime })),
      );

      const { ids } = await walk(async (cursor) =>
        news(`?limit=10${cursor === null ? '' : `&cursor=${cursor}`}`),
      );

      // A igual hora, el de mayor id primero.
      expect(ids).toEqual([...created].reverse());
    });

    it('si entran noticias nuevas entre una página y la siguiente, no hay saltos ni repetidas', async () => {
      const sameTime = ago(10 * MINUTE);
      const original = await insertArticles([
        ...Array.from({ length: 12 }, () => ({ publishedAt: sameTime })),
        ...Array.from({ length: 8 }, (_unused, i) => ({ publishedAt: ago((20 + i) * MINUTE) })),
      ]);
      const expectedOriginal = [...original].sort((a, b) => {
        const rowOf = (id: number) => original.indexOf(id);
        const time = (id: number) =>
          rowOf(id) < 12 ? sameTime.getTime() : ago((20 + rowOf(id) - 12) * MINUTE).getTime();
        return time(b) - time(a) || b - a;
      });
      let late: number[] = [];

      const { ids } = await walk(
        async (cursor) => news(`?limit=5${cursor === null ? '' : `&cursor=${cursor}`}`),
        async (pageNumber) => {
          if (pageNumber !== 2) return;
          // Entre la página 2 y la 3: una más reciente que todas, otra con la MISMA hora de la
          // página en curso (y un id mayor, que cae antes en el orden) y otra más antigua que todas.
          late = await insertArticles([
            { publishedAt: ago(MINUTE) },
            { publishedAt: sameTime },
            { publishedAt: ago(3 * DAY) },
          ]);
        },
      );

      const [newer, sameTimeLater, older] = late as [number, number, number];
      // Ninguna se repite y no falta ninguna de las originales, en su orden.
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.filter((id) => original.includes(id))).toEqual(expectedOriginal);
      // Las que caen ANTES de la posición del cursor no se ven (ya se pasó por ahí); la más
      // antigua sí, al final, porque cae después.
      expect(ids).not.toContain(newer);
      expect(ids).not.toContain(sameTimeLater);
      expect(ids.at(-1)).toBe(older);
    });

    it('nunca devuelve noticias de empresa (company), ni siquiera enlazadas a un valor', async () => {
      const [general, company, shared] = await insertArticles([
        { publishedAt: ago(MINUTE), category: 'general' },
        { publishedAt: ago(2 * MINUTE), category: 'company' },
        { publishedAt: ago(3 * MINUTE), category: 'company' },
      ]);
      await link('AAPL', [company as number, shared as number]);

      const all = await news('?limit=50');
      expect(all.items.map((item) => item.id)).toEqual([general]);
      expect(all.items.every((item) => item.category !== 'company')).toBe(true);
      for (const category of FEEDS) {
        const filtered = await news(`?category=${category}`);
        expect(filtered.items.every((item) => item.category === category)).toBe(true);
      }
      await get('/news?category=company').expect(400);
    });

    it('filtra por categoría y pagina dentro de ella', async () => {
      await insertArticles([
        ...Array.from({ length: 6 }, (_unused, i) => ({
          publishedAt: ago(i * MINUTE),
          category: 'crypto' as const,
        })),
        ...Array.from({ length: 3 }, (_unused, i) => ({
          publishedAt: ago(i * MINUTE),
          category: 'forex' as const,
        })),
      ]);

      const { ids } = await walk(async (cursor) =>
        news(`?category=crypto&limit=4${cursor === null ? '' : `&cursor=${cursor}`}`),
      );

      expect(ids).toHaveLength(6);
      const forex = await news('?category=forex');
      expect(forex.items).toHaveLength(3);
    });

    it(`limit: ${NEWS_DEFAULT_LIMIT} por defecto, hasta ${NEWS_MAX_LIMIT}, y fuera de rango da 400`, async () => {
      await insertArticles(
        Array.from({ length: NEWS_MAX_LIMIT + 5 }, (_unused, i) => ({
          publishedAt: ago(i * MINUTE),
        })),
      );

      const byDefault = await news();
      expect(byDefault.items).toHaveLength(NEWS_DEFAULT_LIMIT);
      expect(byDefault.nextCursor).not.toBeNull();
      expect((await news(`?limit=${NEWS_MAX_LIMIT}`)).items).toHaveLength(NEWS_MAX_LIMIT);
      expect((await news('?limit=1')).items).toHaveLength(1);
      await get('/news?limit=0').expect(400);
      await get(`/news?limit=${NEWS_MAX_LIMIT + 1}`).expect(400);
    });

    it('un cursor inválido o manipulado da 400 con un mensaje claro', async () => {
      const forged = (value: unknown) =>
        Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
      for (const cursor of [
        'no-es-un-cursor',
        forged({ i: 5 }),
        forged({ t: 'ayer', i: 5 }),
        forged({ t: 1, i: 5, extra: true }),
        forged({ t: -5, i: 5 }),
        forged([1, 2]),
      ]) {
        const response = await get(`/news?cursor=${cursor}`).expect(400);
        expect((response.body as ApiErrorBody).message).toBe(
          'cursor no es válido: usa el nextCursor de la página anterior',
        );
      }
      await get(`/news?cursor=${'x'.repeat(201)}`).expect(400);
    });

    it('el estado sale de news_feeds: sin filas, pending; con alguna ready, ready', async () => {
      expect((await news()).state).toEqual({
        status: 'pending',
        message: null,
        updatedAt: null,
        refreshing: false,
      });

      await setFeed('general', 'ready', { fetchedAt: ago(2 * MINUTE) });
      await setFeed('crypto', 'error', {
        message: 'Finnhub devolvió 500',
        fetchedAt: ago(90 * MINUTE),
      });
      await setFeed('forex', 'loading');
      await setFeed('merger', 'unavailable', { message: 'Sin noticias de fusiones' });

      expect((await news()).state).toEqual({
        status: 'ready',
        message: null,
        updatedAt: ago(2 * MINUTE).toISOString(),
        refreshing: true,
      });
      // Una categoría concreta: su propio estado.
      expect((await news('?category=crypto')).state).toEqual({
        status: 'error',
        message: 'Finnhub devolvió 500',
        updatedAt: ago(90 * MINUTE).toISOString(),
        refreshing: false,
      });
      expect((await news('?category=merger')).state).toMatchObject({
        status: 'unavailable',
        message: 'Sin noticias de fusiones',
      });
    });

    it('sin ninguna ready: loading, luego error, luego unavailable, luego pending', async () => {
      await setFeed('general', 'pending');
      await setFeed('crypto', 'unavailable', { message: 'sin clave' });
      expect((await news()).state).toMatchObject({ status: 'unavailable', message: 'sin clave' });
      await setFeed('forex', 'error', { message: 'falló forex' });
      expect((await news()).state).toMatchObject({ status: 'error', message: 'falló forex' });
      await setFeed('merger', 'loading');
      expect((await news()).state).toMatchObject({
        status: 'loading',
        message: null,
        refreshing: true,
      });
    });

    it('NUNCA pide nada al worker: ni escribe news_status ni publica, esté como esté el estado', async () => {
      await setFeed('general', 'pending');
      const aaplId = await idOf('AAPL');

      await news();
      await news('?category=crypto');
      await settle();

      expect(await api.prisma.instrumentNewsStatus.count()).toBe(0);
      expect(suffixed).toEqual([]);
      expect(plain).toEqual([]);
      expect(aaplId).toBeGreaterThan(0);
    });
  });

  describe('GET /instruments/:symbol/news: valores (company y similar)', () => {
    it('una acción ve las suyas; una noticia enlazada a dos valores sale en los dos (una sola fila)', async () => {
      const [onlyAapl, both, onlyMsft, general] = await insertArticles([
        { publishedAt: ago(MINUTE), category: 'company' },
        { publishedAt: ago(2 * MINUTE), category: 'company' },
        { publishedAt: ago(3 * MINUTE), category: 'company' },
        { publishedAt: ago(4 * MINUTE), category: 'general' },
      ]);
      await link('AAPL', [onlyAapl as number, both as number]);
      await link('MSFT', [both as number, onlyMsft as number]);

      const aapl = await forInstrument('AAPL');
      const msft = await forInstrument('MSFT');

      expect(aapl.symbol).toBe('AAPL');
      expect(aapl.scope).toEqual({ kind: 'company', symbol: 'AAPL' });
      expect(aapl.items.map((item) => item.id)).toEqual([onlyAapl, both]);
      expect(msft.items.map((item) => item.id)).toEqual([both, onlyMsft]);
      expect(await api.prisma.newsArticle.count({ where: { id: both } })).toBe(1);
      // Las generales no salen en la ficha de una acción (las suyas son las enlazadas).
      expect([...aapl.items, ...msft.items].map((item) => item.id)).not.toContain(general);
    });

    it('una noticia que pasó de company a una categoría general sigue saliendo en la ficha', async () => {
      const [article] = await insertArticles([{ publishedAt: ago(MINUTE), category: 'general' }]);
      await link('AAPL', [article as number]);

      expect((await forInstrument('AAPL')).items.map((item) => item.id)).toEqual([article]);
    });

    it('la respuesta lleva los campos del contrato, sin caché, con la fecha en ISO', async () => {
      const [article] = await insertArticles([
        { publishedAt: ago(MINUTE), category: 'company', summary: 'Apple sube.' },
      ]);
      await link('AAPL', [article as number]);

      const response = await get('/instruments/AAPL/news').expect(200);

      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        symbol: 'AAPL',
        scope: { kind: 'company', symbol: 'AAPL' },
        items: [
          {
            id: article,
            headline: expect.any(String),
            summary: 'Apple sube.',
            source: 'Reuters',
            url: expect.stringContaining('https://'),
            publishedAt: ago(MINUTE).toISOString(),
            category: 'company',
          },
        ],
        nextCursor: null,
        state: { status: 'pending', message: null, updatedAt: null, refreshing: true },
      });
    });

    it('un ETF irlandés (CSPX.L) ve las del ETF de EE.UU. parecido, pero la respuesta es de CSPX.L', async () => {
      const [spyNews, aaplNews] = await insertArticles([
        { publishedAt: ago(MINUTE), category: 'company' },
        { publishedAt: ago(2 * MINUTE), category: 'company' },
      ]);
      await link('SPY', [spyNews as number]);
      await link('AAPL', [aaplNews as number]);

      const response = await forInstrument('CSPX.L');

      expect(response.symbol).toBe('CSPX.L');
      expect(response.scope).toEqual({ kind: 'similar', symbol: 'SPY', sameIndex: true });
      expect(response.items.map((item) => item.id)).toEqual([spyNews]);
      // La solicitud es la de SPY: ni se escribe ni se publica nada de CSPX.L.
      expect(await statusOf('CSPX.L')).toBeNull();
      expect(await statusOf('SPY')).toMatchObject({ status: 'pending', requestedAt: NOW });
      await settle();
      expect(suffixed).toEqual([{ symbol: 'SPY', at: NOW.toISOString() }]);
    });

    it('si el ETF parecido no está en el catálogo: solo las generales y no se pide nada', async () => {
      const [general] = await insertArticles([{ publishedAt: ago(MINUTE), category: 'general' }]);
      await setFeed('general', 'ready', { fetchedAt: ago(MINUTE) });
      await api.prisma.instrument.update({ where: { symbol: 'SPY' }, data: { symbol: 'SPYX' } });
      try {
        const response = await forInstrument('CSPX.L');

        expect(response.symbol).toBe('CSPX.L');
        expect(response.scope).toEqual({ kind: 'categories', categories: ['general'] });
        expect(response.items.map((item) => item.id)).toEqual([general]);
        expect(response.state).toMatchObject({ status: 'ready', refreshing: false });
        await settle();
        expect(await api.prisma.instrumentNewsStatus.count()).toBe(0);
        expect(suffixed).toEqual([]);
      } finally {
        await api.prisma.instrument.update({ where: { symbol: 'SPYX' }, data: { symbol: 'SPY' } });
      }
    });

    it('un símbolo con punto (BRK.B) es de empresa como cualquier otro', async () => {
      const response = await forInstrument('BRK.B');
      expect(response.scope).toEqual({ kind: 'company', symbol: 'BRK.B' });
      await settle();
      expect(suffixed).toEqual([{ symbol: 'BRK.B', at: NOW.toISOString() }]);
    });

    it('pagina sin saltos ni repetidas, también con la misma hora, y solo la primera página pide la carga', async () => {
      const sameTime = ago(5 * MINUTE);
      const created = await insertArticles(
        Array.from({ length: 23 }, () => ({ publishedAt: sameTime, category: 'company' as const })),
      );
      await link('AAPL', created);

      const { ids, pages } = await walk(async (cursor) =>
        forInstrument('AAPL', `?limit=5${cursor === null ? '' : `&cursor=${cursor}`}`),
      );

      expect(pages).toBe(5);
      expect(ids).toEqual([...created].reverse());
      await settle();
      // Una sola solicitud: la de la primera página.
      expect(suffixed).toHaveLength(1);
    });

    it('en las páginas siguientes no se pide la carga aunque no haya fila', async () => {
      const created = await insertArticles(
        Array.from({ length: 4 }, (_unused, i) => ({
          publishedAt: ago(i * MINUTE),
          category: 'company' as const,
        })),
      );
      await link('AAPL', created);
      const first = await forInstrument('AAPL', '?limit=2');
      await api.prisma.instrumentNewsStatus.deleteMany();
      suffixed.length = 0;

      const second = await forInstrument('AAPL', `?limit=2&cursor=${first.nextCursor}`);

      expect(second.items).toHaveLength(2);
      expect(second.state).toMatchObject({ status: 'pending', refreshing: false });
      expect(await api.prisma.instrumentNewsStatus.count()).toBe(0);
      await settle();
      expect(suffixed).toEqual([]);
    });

    it('instrumento inexistente: 404; símbolo inválido: 400; category no se admite', async () => {
      const missing = await get('/instruments/NOEXISTE/news').expect(404);
      expect((missing.body as ApiErrorBody).message).toBe('No existe el instrumento NOEXISTE');
      await get('/instruments/AA$PL/news').expect(400);
      await get('/instruments/AAPL/news?category=general').expect(400);
      await get('/instruments/AAPL/news?limit=0').expect(400);
      await get('/instruments/AAPL/news?cursor=manipulado').expect(400);
      await settle();
      expect(await api.prisma.instrumentNewsStatus.count()).toBe(0);
      expect(suffixed).toEqual([]);
    });

    it('un cursor manipulado da 400 sin pedir la carga', async () => {
      await get('/instruments/AAPL/news?cursor=manipulado').expect(400);
      expect(await api.prisma.instrumentNewsStatus.count()).toBe(0);
    });
  });

  describe('GET /instruments/:symbol/news: carga bajo demanda', () => {
    it('sin fila: la registra una sola vez, avisa en el canal CON sufijo y en el de siempre no llega nada', async () => {
      const response = await forInstrument('AAPL');

      expect(response.state).toEqual({
        status: 'pending',
        message: null,
        updatedAt: null,
        refreshing: true,
      });
      expect(await statusOf('AAPL')).toMatchObject({
        status: 'pending',
        message: null,
        requestedAt: NOW,
        fetchedAt: null,
      });
      await settle();
      expect(suffixed).toEqual([{ symbol: 'AAPL', at: NOW.toISOString() }]);
      expect(plain).toEqual([]);
    });

    it('varias llamadas seguidas (y simultáneas) registran UNA solicitud y publican UN aviso', async () => {
      await forInstrument('MSFT');
      await forInstrument('MSFT');
      await forInstrument('MSFT');
      const burst = await Promise.all(Array.from({ length: 12 }, () => forInstrument('AAPL')));

      expect(burst.every((response) => response.state.refreshing)).toBe(true);
      expect(await api.prisma.instrumentNewsStatus.count()).toBe(2);
      await settle();
      expect(suffixed.map((request_) => request_.symbol).sort()).toEqual(['AAPL', 'MSFT']);
      expect(plain).toEqual([]);
    });

    it('el aviso es un NewsRequest con el símbolo y la hora del reloj', async () => {
      await forInstrument('AAPL');
      await settle();
      expect(suffixed).toEqual([{ symbol: 'AAPL', at: '2026-04-01T12:00:00.000Z' }]);
    });

    it.each([
      // [estado, ajustes de la fila, ¿se pide?, estado después, ¿conserva updated_at?]
      ['ready con datos de hace 14 min', 'ready', { fetchedAt: ago(14 * MINUTE) }, false],
      ['ready con datos de hace 16 min', 'ready', { fetchedAt: ago(16 * MINUTE) }, true],
      ['ready sin fecha de descarga', 'ready', { fetchedAt: null }, true],
      ['pending sin solicitud', 'pending', {}, true],
      ['pending con solicitud de hace 1 min', 'pending', { requestedAt: ago(MINUTE) }, false],
      ['pending con solicitud de hace 3 min', 'pending', { requestedAt: ago(3 * MINUTE) }, true],
      ['loading recién escrito', 'loading', { updatedAt: ago(MINUTE) }, false],
      ['loading de hace 9 min sin solicitud', 'loading', { updatedAt: ago(9 * MINUTE) }, false],
      [
        'loading de hace 11 min sin solicitud (colgado)',
        'loading',
        { updatedAt: ago(11 * MINUTE) },
        true,
      ],
      [
        'loading de hace 11 min CON solicitud',
        'loading',
        { updatedAt: ago(11 * MINUTE), requestedAt: ago(5 * MINUTE) },
        false,
      ],
      ['error de hace 1 min', 'error', { message: 'Finnhub 500', updatedAt: ago(MINUTE) }, false],
      [
        'error de hace 3 min',
        'error',
        { message: 'Finnhub 500', updatedAt: ago(3 * MINUTE) },
        true,
      ],
      [
        'unavailable de hace 1 h',
        'unavailable',
        { message: 'sin clave', updatedAt: ago(60 * MINUTE) },
        false,
      ],
      [
        'unavailable de hace 2 días',
        'unavailable',
        { message: 'sin clave', updatedAt: ago(2 * DAY) },
        true,
      ],
    ] as const)('%s', async (_name, status, overrides, requested) => {
      const before = await setStatus('AAPL', status, overrides);

      const response = await forInstrument('AAPL');

      const after = await statusOf('AAPL');
      await settle();
      expect(suffixed).toHaveLength(requested ? 1 : 0);
      if (!requested) {
        expect(after).toEqual(before);
        return;
      }
      expect(after?.requestedAt).toEqual(NOW);
      expect(response.state.refreshing).toBe(true);
      if (status === 'ready' || status === 'loading') {
        // Conserva el estado (se sigue sirviendo lo que hay o el worker sigue en ello).
        expect(after).toMatchObject({
          status,
          message: before.message,
          updatedAt: before.updatedAt,
          fetchedAt: before.fetchedAt,
        });
      } else {
        // Cualquier otro pasa a pending, sin motivo, y la fila anota el cambio.
        expect(after).toMatchObject({ status: 'pending', message: null, updatedAt: NOW });
        expect(response.state).toMatchObject({ status: 'pending', message: null });
      }
    });

    it('ready con datos viejos sigue sirviendo las noticias y dice que se está actualizando', async () => {
      const [article] = await insertArticles([{ publishedAt: ago(MINUTE), category: 'company' }]);
      await link('AAPL', [article as number]);
      await setStatus('AAPL', 'ready', { fetchedAt: ago(20 * MINUTE) });

      const response = await forInstrument('AAPL');

      expect(response.items.map((item) => item.id)).toEqual([article]);
      expect(response.state).toEqual({
        status: 'ready',
        message: null,
        updatedAt: ago(20 * MINUTE).toISOString(),
        refreshing: true,
      });
    });

    it('cuando el worker termina (requested_at a null), deja de decir refreshing', async () => {
      await forInstrument('AAPL');
      await api.prisma.instrumentNewsStatus.update({
        where: { instrumentId: await idOf('AAPL') },
        data: { status: 'ready', requestedAt: null, fetchedAt: NOW, updatedAt: NOW },
      });

      const response = await forInstrument('AAPL');

      expect(response.state).toEqual({
        status: 'ready',
        message: null,
        updatedAt: NOW.toISOString(),
        refreshing: false,
      });
      await settle();
      expect(suffixed).toHaveLength(1);
    });

    it('unavailable y error muestran el motivo', async () => {
      await setStatus('AAPL', 'unavailable', {
        message: 'Falta la clave de Finnhub',
        updatedAt: ago(MINUTE),
      });
      await setStatus('MSFT', 'error', { message: 'Finnhub devolvió 500', updatedAt: ago(MINUTE) });

      expect((await forInstrument('AAPL')).state).toMatchObject({
        status: 'unavailable',
        message: 'Falta la clave de Finnhub',
      });
      expect((await forInstrument('MSFT')).state).toMatchObject({
        status: 'error',
        message: 'Finnhub devolvió 500',
      });
    });
  });

  describe('GET /instruments/:symbol/news: categorías (cripto, divisas)', () => {
    it('BTC/USD (con la barra codificada): las de cripto, con el estado de su categoría y sin pedir nada', async () => {
      const [crypto, other] = await insertArticles([
        { publishedAt: ago(MINUTE), category: 'crypto' },
        { publishedAt: ago(2 * MINUTE), category: 'general' },
      ]);
      await setFeed('crypto', 'ready', { fetchedAt: ago(3 * MINUTE) });

      const response = await forInstrument('BTC/USD');

      expect(response.symbol).toBe('BTC/USD');
      expect(response.scope).toEqual({ kind: 'categories', categories: ['crypto'] });
      expect(response.items.map((item) => item.id)).toEqual([crypto]);
      expect(response.items.map((item) => item.id)).not.toContain(other);
      expect(response.state).toEqual({
        status: 'ready',
        message: null,
        updatedAt: ago(3 * MINUTE).toISOString(),
        refreshing: false,
      });
      await settle();
      expect(await api.prisma.instrumentNewsStatus.count()).toBe(0);
      expect(suffixed).toEqual([]);
    });

    it('EUR/USD: las de divisas y las generales, juntas y ordenadas por fecha', async () => {
      const [forex, general, crypto, merger] = await insertArticles([
        { publishedAt: ago(2 * MINUTE), category: 'forex' },
        { publishedAt: ago(MINUTE), category: 'general' },
        { publishedAt: ago(30 * 1000), category: 'crypto' },
        { publishedAt: ago(10 * 1000), category: 'merger' },
      ]);
      await setFeed('forex', 'error', { message: 'forex roto' });
      await setFeed('general', 'loading');

      const response = await forInstrument('EUR/USD');

      expect(response.scope).toEqual({ kind: 'categories', categories: ['forex', 'general'] });
      expect(response.items.map((item) => item.id)).toEqual([general, forex]);
      expect(response.items.map((item) => item.id)).not.toContain(crypto);
      expect(response.items.map((item) => item.id)).not.toContain(merger);
      expect(response.state).toMatchObject({
        status: 'loading',
        message: null,
        refreshing: true,
      });
      expect(await api.prisma.instrumentNewsStatus.count()).toBe(0);
    });

    it('pagina las categorías sin saltos ni repetidas', async () => {
      const sameTime = ago(MINUTE);
      const created = await insertArticles(
        Array.from({ length: 17 }, (_unused, i) => ({
          publishedAt: sameTime,
          category: (i % 2 === 0 ? 'forex' : 'general') as NewsCategory,
        })),
      );

      const { ids } = await walk(async (cursor) =>
        forInstrument('EUR/USD', `?limit=4${cursor === null ? '' : `&cursor=${cursor}`}`),
      );

      expect(ids).toEqual([...created].reverse());
    });
  });
});
