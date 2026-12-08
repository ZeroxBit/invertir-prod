import type { FinnhubNewsArticle } from '@invertir/fundamentals';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { MSG_NO_KEY, MSG_NO_PLAN } from '../../src/news/messages';
import { PrismaNewsStore } from '../../src/news/news.store';
import type { PrismaService } from '../../src/prisma/prisma.service';
import { article, articles, NEWS_NOW } from '../helpers/news';
import { createPrisma, createRedis, resetDatabase, resetRedis } from './helpers';

/**
 * El almacén de noticias contra PostgreSQL de verdad (BD `invertir_test_worker`): el SQL, los CHECK,
 * el `ON CONFLICT`, los enlaces y la cascada. Sin red ni Redis salvo para vaciar el índice 1.
 */
let prisma: PrismaService;
let redis: Redis;
let store: PrismaNewsStore;
let aaplId: number;
let msftId: number;

const DAY_MS = 86_400_000;
const MINUTE = 60_000;
const ago = (ms: number) => new Date(NEWS_NOW.getTime() - ms);

async function rows<T>(sql: string, ...params: unknown[]): Promise<T[]> {
  return prisma.$queryRawUnsafe<T[]>(sql, ...params);
}

const count = async (table: string, where = 'true'): Promise<number> =>
  (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE ${where}`))[0]!.n;

const statusOf = async (id: number) =>
  (
    await rows<{
      status: string;
      message: string | null;
      requested_at: Date | null;
      fetched_at: Date | null;
      updated_at: Date;
    }>(
      `SELECT status::text, message, requested_at, fetched_at, updated_at FROM news_status
       WHERE instrument_id = $1`,
      id,
    )
  )[0];

const feedOf = async (category: string) =>
  (
    await rows<{
      status: string;
      message: string | null;
      fetched_at: Date | null;
      updated_at: Date;
    }>(
      `SELECT status::text, message, fetched_at, updated_at FROM news_feeds WHERE category = $1::news_category`,
      category,
    )
  )[0];

const categoryOf = async (providerId: number) =>
  (
    await rows<{ category: string }>(
      `SELECT category::text FROM news_articles WHERE provider_id = $1`,
      providerId,
    )
  )[0]?.category;

const linksOf = async (providerId: number): Promise<string[]> =>
  (
    await rows<{ symbol: string }>(
      `SELECT i.symbol FROM news_instruments ni
       JOIN news_articles a ON a.id = ni.article_id
       JOIN instruments i ON i.id = ni.instrument_id
       WHERE a.provider_id = $1 ORDER BY i.symbol`,
      providerId,
    )
  ).map((row) => row.symbol);

/** Guarda las noticias de un valor como lo hace el cargador. */
const saveCompany = (
  instrumentId: number,
  list: readonly FinnhubNewsArticle[],
  startedAt = NEWS_NOW,
  now = NEWS_NOW,
) => store.saveCompanyNews({ instrumentId, articles: list, startedAt, now });

beforeAll(async () => {
  prisma = createPrisma();
  redis = createRedis();
  store = new PrismaNewsStore(prisma);
});

afterAll(async () => {
  await resetDatabase(prisma);
  await resetRedis(redis);
  await redis.quit();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  await prisma.$executeRawUnsafe(`
    INSERT INTO instruments (symbol, name, exchange, type, currency, is_tracked) VALUES
      ('AAPL', 'Apple Inc.', 'NASDAQ', 'stock', 'USD', false),
      ('MSFT', 'Microsoft', 'NASDAQ', 'stock', 'USD', false),
      ('OLD', 'Inactiva', 'NYSE', 'stock', 'USD', false)`);
  await prisma.$executeRawUnsafe(`UPDATE instruments SET is_active = false WHERE symbol = 'OLD'`);
  aaplId = (await store.findInstrument('AAPL'))!.id;
  msftId = (await store.findInstrument('MSFT'))!.id;
});

describe('PrismaNewsStore: instrumentos y estado', () => {
  it('findInstrument devuelve el valor, su tipo y si está activo; un símbolo que no existe, nada', async () => {
    expect(await store.findInstrument('AAPL')).toEqual({
      id: aaplId,
      symbol: 'AAPL',
      type: 'stock',
      isActive: true,
    });
    expect((await store.findInstrument('OLD'))?.isActive).toBe(false);
    expect(await store.findInstrument('NOPE')).toBeUndefined();
  });

  it('getStatus lee la fila de estado, y es undefined si no hay', async () => {
    expect(await store.getStatus(aaplId)).toBeUndefined();
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, requested_at) VALUES ($1, 'pending', $2)`,
      aaplId,
      ago(MINUTE),
    );

    expect(await store.getStatus(aaplId)).toMatchObject({
      status: 'pending',
      message: null,
      requestedAt: ago(MINUTE),
      fetchedAt: null,
    });
  });

  it('markLoading crea la fila si falta y no toca requested_at', async () => {
    await store.markLoading(aaplId, NEWS_NOW);
    expect(await statusOf(aaplId)).toMatchObject({ status: 'loading', requested_at: null });

    await prisma.$executeRawUnsafe(
      `UPDATE news_status SET status = 'error', message = 'x', requested_at = $2 WHERE instrument_id = $1`,
      aaplId,
      ago(MINUTE),
    );
    await store.markLoading(aaplId, NEWS_NOW);

    expect(await statusOf(aaplId)).toMatchObject({
      status: 'loading',
      message: null,
      requested_at: ago(MINUTE),
    });
  });

  it('markLoading deja una fila ready tal cual (la web sigue viendo lo guardado)', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, fetched_at, updated_at, requested_at)
       VALUES ($1, 'ready', $2, $2, $3)`,
      aaplId,
      ago(3_600_000),
      ago(MINUTE),
    );

    await store.markLoading(aaplId, NEWS_NOW);

    expect(await statusOf(aaplId)).toMatchObject({
      status: 'ready',
      fetched_at: ago(3_600_000),
      updated_at: ago(3_600_000),
      requested_at: ago(MINUTE),
    });
  });
});

describe('PrismaNewsStore: guardar noticias de un valor', () => {
  it('guarda las noticias, las enlaza y deja ready con fetched_at, mensaje nulo y requested_at limpio', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, message, requested_at)
       VALUES ($1, 'loading', 'x', $2)`,
      aaplId,
      ago(MINUTE),
    );

    const result = await saveCompany(aaplId, articles(1, 3));

    expect(result).toEqual({ inserted: 3, promoted: 0, rejected: 0 });
    expect(await count('news_articles', `category = 'company'`)).toBe(3);
    expect(await count('news_instruments', `instrument_id = ${aaplId}`)).toBe(3);
    expect(await statusOf(aaplId)).toMatchObject({
      status: 'ready',
      message: null,
      requested_at: null,
      fetched_at: NEWS_NOW,
    });
  });

  it('guarda los campos tal cual: titular, resumen, fuente, enlace y fecha', async () => {
    await saveCompany(aaplId, [
      article(7, {
        headline: 'Titular con ñ y emoji 😀',
        summary: null,
        source: 'Diario',
        url: 'https://news.example.com/a?b=c&d=e',
        publishedAt: new Date('2026-12-06T08:15:30.123Z'),
      }),
    ]);

    const [row] = await rows<{
      headline: string;
      summary: string | null;
      source: string;
      url: string;
      published_at: Date;
    }>(
      `SELECT headline, summary, source, url, published_at FROM news_articles WHERE provider_id = 7`,
    );
    expect(row).toEqual({
      headline: 'Titular con ñ y emoji 😀',
      summary: null,
      source: 'Diario',
      url: 'https://news.example.com/a?b=c&d=e',
      published_at: new Date('2026-12-06T08:15:30.123Z'),
    });
  });

  it('un resumen nulo y otro con texto en el mismo lote (matriz con null) se guardan bien', async () => {
    const result = await saveCompany(aaplId, [
      article(1, { summary: null }),
      article(2, { summary: 'Con resumen.' }),
      article(3, { summary: null }),
    ]);

    expect(result.inserted).toBe(3);
    expect(
      await rows<{ provider_id: number; summary: string | null }>(
        `SELECT provider_id, summary FROM news_articles ORDER BY provider_id`,
      ),
    ).toEqual([
      { provider_id: 1, summary: null },
      { provider_id: 2, summary: 'Con resumen.' },
      { provider_id: 3, summary: null },
    ]);
  });

  it('una noticia compartida por AAPL y MSFT es UNA fila con DOS enlaces', async () => {
    await saveCompany(aaplId, [article(1), article(2)]);

    const second = await saveCompany(msftId, [article(2), article(3)]);

    expect(second.inserted).toBe(1); // solo la 3 es nueva
    expect(await count('news_articles')).toBe(3);
    expect(await linksOf(2)).toEqual(['AAPL', 'MSFT']);
    expect(await linksOf(1)).toEqual(['AAPL']);
    expect(await linksOf(3)).toEqual(['MSFT']);
  });

  it('enlaza TODAS las del lote, también las que ya existían por otro valor, sin duplicar enlaces', async () => {
    await saveCompany(aaplId, articles(1, 5));
    await saveCompany(msftId, articles(1, 5));
    const again = await saveCompany(msftId, articles(1, 5));

    expect(again.inserted).toBe(0);
    expect(await count('news_instruments', `instrument_id = ${msftId}`)).toBe(5);
    expect(await count('news_instruments')).toBe(10);
  });

  it('una noticia que ya existe no cambia (ni su fecha ni su titular)', async () => {
    await saveCompany(aaplId, [article(1, { headline: 'Original' })]);

    await saveCompany(msftId, [article(1, { headline: 'Cambiado', summary: null })]);

    const [row] = await rows<{ headline: string; summary: string | null }>(
      `SELECT headline, summary FROM news_articles WHERE provider_id = 1`,
    );
    expect(row?.headline).toBe('Original');
    expect(row?.summary).not.toBeNull();
  });

  it('cero noticias también es ready y no borra nada', async () => {
    await saveCompany(aaplId, articles(1, 3));

    const result = await saveCompany(aaplId, [], NEWS_NOW, new Date(NEWS_NOW.getTime() + MINUTE));

    expect(result).toEqual({ inserted: 0, promoted: 0, rejected: 0 });
    expect(await count('news_articles')).toBe(3);
    expect(await count('news_instruments', `instrument_id = ${aaplId}`)).toBe(3);
    expect(await statusOf(aaplId)).toMatchObject({
      status: 'ready',
      fetched_at: new Date(NEWS_NOW.getTime() + MINUTE),
    });
  });

  it('guarda en lotes de hasta 250 y todo en una transacción (más de 600 noticias)', async () => {
    const result = await saveCompany(aaplId, articles(1, 620));

    expect(result.inserted).toBe(620);
    expect(await count('news_articles')).toBe(620);
    expect(await count('news_instruments', `instrument_id = ${aaplId}`)).toBe(620);
  });

  describe('requested_at: una solicitud que llega durante la descarga', () => {
    it('se borra si no es posterior al inicio de la descarga', async () => {
      await prisma.$executeRawUnsafe(
        `INSERT INTO news_status (instrument_id, status, requested_at) VALUES ($1, 'loading', $2)`,
        aaplId,
        NEWS_NOW,
      );

      await saveCompany(aaplId, articles(1, 1), NEWS_NOW);

      expect((await statusOf(aaplId))?.requested_at).toBeNull();
    });

    it('se conserva si es posterior al inicio (queda para otra pasada)', async () => {
      const later = new Date(NEWS_NOW.getTime() + 1);
      await prisma.$executeRawUnsafe(
        `INSERT INTO news_status (instrument_id, status, requested_at) VALUES ($1, 'loading', $2)`,
        aaplId,
        later,
      );

      await saveCompany(aaplId, articles(1, 1), NEWS_NOW);

      expect(await statusOf(aaplId)).toMatchObject({ status: 'ready', requested_at: later });
    });

    it('closeCompany aplica la misma regla', async () => {
      const later = new Date(NEWS_NOW.getTime() + MINUTE);
      await prisma.$executeRawUnsafe(
        `INSERT INTO news_status (instrument_id, status, requested_at) VALUES ($1, 'loading', $2), ($3, 'loading', $4)`,
        aaplId,
        later,
        msftId,
        ago(MINUTE),
      );

      await store.closeCompany(aaplId, {
        status: 'unavailable',
        message: MSG_NO_PLAN,
        now: NEWS_NOW,
        startedAt: NEWS_NOW,
      });
      await store.closeCompany(msftId, {
        status: 'error',
        message: 'm',
        now: NEWS_NOW,
        startedAt: NEWS_NOW,
      });

      expect(await statusOf(aaplId)).toMatchObject({
        status: 'unavailable',
        message: MSG_NO_PLAN,
        requested_at: later,
      });
      expect(await statusOf(msftId)).toMatchObject({
        status: 'error',
        message: 'm',
        requested_at: null,
      });
    });
  });

  describe('closeCompany', () => {
    it('conserva el fetched_at anterior', async () => {
      await saveCompany(aaplId, articles(1, 2));

      await store.closeCompany(aaplId, {
        status: 'error',
        message: 'fallo',
        now: new Date(NEWS_NOW.getTime() + MINUTE),
        startedAt: new Date(NEWS_NOW.getTime() + MINUTE),
      });

      expect(await statusOf(aaplId)).toMatchObject({
        status: 'error',
        message: 'fallo',
        fetched_at: NEWS_NOW,
      });
    });

    it('crea la fila si no existía', async () => {
      await store.closeCompany(aaplId, {
        status: 'unavailable',
        message: MSG_NO_KEY,
        now: NEWS_NOW,
        startedAt: NEWS_NOW,
      });

      expect(await statusOf(aaplId)).toMatchObject({
        status: 'unavailable',
        message: MSG_NO_KEY,
        fetched_at: null,
      });
    });
  });
});

describe('PrismaNewsStore: guardar una categoría general', () => {
  it('guarda con su categoría y deja la categoría ready', async () => {
    const result = await store.saveFeedNews({
      category: 'crypto',
      articles: articles(10, 4),
      now: NEWS_NOW,
    });

    expect(result).toEqual({ inserted: 4, promoted: 0, rejected: 0 });
    expect(await count('news_articles', `category = 'crypto'`)).toBe(4);
    expect(await count('news_instruments')).toBe(0);
    expect(await feedOf('crypto')).toMatchObject({
      status: 'ready',
      message: null,
      fetched_at: NEWS_NOW,
    });
  });

  it('una noticia que estaba como company pasa a la categoría general', async () => {
    await saveCompany(aaplId, [article(1), article(2)]);

    const result = await store.saveFeedNews({
      category: 'general',
      articles: [article(1), article(5)],
      now: NEWS_NOW,
    });

    expect(result).toEqual({ inserted: 1, promoted: 1, rejected: 0 });
    expect(await categoryOf(1)).toBe('general');
    expect(await categoryOf(2)).toBe('company');
    // El enlace con el valor se conserva.
    expect(await linksOf(1)).toEqual(['AAPL']);
  });

  it('al revés no: una general que aparece en las noticias de un valor sigue siendo general', async () => {
    await store.saveFeedNews({ category: 'general', articles: [article(1)], now: NEWS_NOW });

    const result = await saveCompany(aaplId, [article(1), article(2)]);

    expect(result).toMatchObject({ inserted: 1, promoted: 0 });
    expect(await categoryOf(1)).toBe('general');
    expect(await categoryOf(2)).toBe('company');
    // Pero queda enlazada con el valor.
    expect(await linksOf(1)).toEqual(['AAPL']);
  });

  it('una noticia de una categoría general no cambia a otra general', async () => {
    await store.saveFeedNews({ category: 'general', articles: [article(1)], now: NEWS_NOW });

    const result = await store.saveFeedNews({
      category: 'merger',
      articles: [article(1)],
      now: NEWS_NOW,
    });

    expect(result).toEqual({ inserted: 0, promoted: 0, rejected: 0 });
    expect(await categoryOf(1)).toBe('general');
  });

  it('closeFeed conserva fetched_at; listFeeds devuelve las categorías', async () => {
    await store.saveFeedNews({ category: 'forex', articles: [], now: NEWS_NOW });

    await store.closeFeed('forex', {
      status: 'error',
      message: 'fallo',
      now: new Date(NEWS_NOW.getTime() + MINUTE),
    });
    await store.closeFeed('merger', {
      status: 'unavailable',
      message: MSG_NO_PLAN,
      now: NEWS_NOW,
    });

    const feeds = await store.listFeeds();
    expect(feeds.map((feed) => feed.category).sort()).toEqual(['forex', 'merger']);
    expect(feeds.find((feed) => feed.category === 'forex')).toMatchObject({
      status: 'error',
      message: 'fallo',
      fetchedAt: NEWS_NOW,
    });
    expect(feeds.find((feed) => feed.category === 'merger')).toMatchObject({
      status: 'unavailable',
      fetchedAt: null,
    });
  });

  it('markFeedLoading crea la fila, y deja una ready tal cual', async () => {
    await store.markFeedLoading('general', NEWS_NOW);
    expect((await feedOf('general'))?.status).toBe('loading');

    await store.saveFeedNews({ category: 'crypto', articles: [], now: ago(MINUTE) });
    await store.markFeedLoading('crypto', NEWS_NOW);
    expect(await feedOf('crypto')).toMatchObject({ status: 'ready', updated_at: ago(MINUTE) });
  });
});

describe('PrismaNewsStore: filas que la BD rechazaría', () => {
  it('una fila inválida no pierde el lote: se guardan las demás y se cuenta la descartada', async () => {
    const result = await saveCompany(aaplId, [
      article(1),
      article(2, { url: 'ftp://no.example/a' }),
      article(3, { headline: '   ' }),
      article(4, { summary: 'x'.repeat(281) }),
      article(5, { summary: '  ' }),
      article(6, { source: '' }),
      article(0),
      article(7),
    ]);

    expect(result).toEqual({ inserted: 2, promoted: 0, rejected: 6 });
    expect(
      (await rows<{ provider_id: number }>(`SELECT provider_id FROM news_articles ORDER BY 1`)).map(
        (row) => row.provider_id,
      ),
    ).toEqual([1, 7]);
    expect(await count('news_instruments', `instrument_id = ${aaplId}`)).toBe(2);
    // El valor queda ready igualmente.
    expect((await statusOf(aaplId))?.status).toBe('ready');
  });

  it('con summary de 280 caracteres justos entra; con emojis se cuentan por caracteres', async () => {
    const result = await saveCompany(aaplId, [
      article(1, { summary: 'a'.repeat(280) }),
      article(2, { summary: '😀'.repeat(280) }),
      article(3, { summary: '😀'.repeat(281) }),
    ]);

    expect(result).toMatchObject({ inserted: 2, rejected: 1 });
  });
});

describe('PrismaNewsStore: pendientes y atascados', () => {
  it('listPending devuelve los valores ACTIVOS con requested_at, el más antiguo primero', async () => {
    const oldId = (await store.findInstrument('OLD'))!.id;
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, requested_at) VALUES
         ($1, 'pending', $2), ($3, 'ready', $4), ($5, 'pending', $6)`,
      msftId,
      ago(MINUTE),
      aaplId,
      ago(5 * MINUTE),
      oldId,
      ago(MINUTE),
    );

    expect(await store.listPending()).toEqual(['AAPL', 'MSFT']);
  });

  it('listPending ignora los que no tienen solicitud pendiente', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, requested_at) VALUES ($1, 'ready', NULL)`,
      aaplId,
    );

    expect(await store.listPending()).toEqual([]);
  });

  it('listStuckLoading devuelve los loading de olderThan o antes (límite incluido) y activos', async () => {
    const oldId = (await store.findInstrument('OLD'))!.id;
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, updated_at) VALUES
         ($1, 'loading', $2), ($3, 'loading', $4), ($5, 'loading', $6)`,
      aaplId,
      ago(10 * MINUTE),
      msftId,
      ago(MINUTE),
      oldId,
      ago(10 * MINUTE),
    );

    expect(await store.listStuckLoading(ago(3 * MINUTE))).toEqual(['AAPL']);
    expect(await store.listStuckLoading(ago(MINUTE))).toEqual(['AAPL', 'MSFT']);
    expect(await store.listStuckLoading(ago(11 * MINUTE))).toEqual([]);
  });

  it('un ready o un error no es un loading atascado', async () => {
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, updated_at) VALUES ($1, 'ready', $3), ($2, 'error', $3)`,
      aaplId,
      msftId,
      ago(DAY_MS),
    );

    expect(await store.listStuckLoading(NEWS_NOW)).toEqual([]);
  });
});

describe('PrismaNewsStore: retención', () => {
  it('borra lo anterior al límite y sus enlaces caen en cascada; lo demás se conserva', async () => {
    await saveCompany(aaplId, [
      article(1, { publishedAt: ago(31 * DAY_MS) }),
      article(2, { publishedAt: ago(29 * DAY_MS) }),
    ]);
    await store.saveFeedNews({
      category: 'general',
      articles: [article(3, { publishedAt: ago(40 * DAY_MS) }), article(4)],
      now: NEWS_NOW,
    });
    expect(await count('news_instruments')).toBe(2);

    const deleted = await store.deleteOlderThan(ago(30 * DAY_MS));

    expect(deleted).toBe(2);
    expect(
      (await rows<{ provider_id: number }>(`SELECT provider_id FROM news_articles ORDER BY 1`)).map(
        (row) => row.provider_id,
      ),
    ).toEqual([2, 4]);
    // El enlace de la borrada cayó en cascada y el de la que sigue, no.
    expect(await count('news_instruments')).toBe(1);
    expect(await linksOf(2)).toEqual(['AAPL']);
    // El estado del valor y de la categoría no se toca.
    expect((await statusOf(aaplId))?.status).toBe('ready');
    expect((await feedOf('general'))?.status).toBe('ready');
  });

  it('sin nada antiguo borra cero', async () => {
    await saveCompany(aaplId, articles(1, 3));

    expect(await store.deleteOlderThan(ago(30 * DAY_MS))).toBe(0);
    expect(await count('news_articles')).toBe(3);
  });

  it('al borrar un valor, caen su estado y sus enlaces, pero las noticias se quedan', async () => {
    await saveCompany(aaplId, articles(1, 2));

    await prisma.$executeRawUnsafe(`DELETE FROM instruments WHERE id = $1`, aaplId);

    expect(await count('news_status')).toBe(0);
    expect(await count('news_instruments')).toBe(0);
    expect(await count('news_articles')).toBe(2);
  });
});

describe('PrismaNewsStore: sin clave de Finnhub', () => {
  it('markFeedsUnavailable crea o actualiza las cuatro categorías generales', async () => {
    await store.saveFeedNews({ category: 'general', articles: [], now: ago(MINUTE) });

    await store.markFeedsUnavailable(MSG_NO_KEY, NEWS_NOW);

    const feeds = await rows<{ category: string; status: string; message: string | null }>(
      `SELECT category::text, status::text, message FROM news_feeds ORDER BY category::text`,
    );
    expect(feeds).toEqual([
      { category: 'crypto', status: 'unavailable', message: MSG_NO_KEY },
      { category: 'forex', status: 'unavailable', message: MSG_NO_KEY },
      { category: 'general', status: 'unavailable', message: MSG_NO_KEY },
      { category: 'merger', status: 'unavailable', message: MSG_NO_KEY },
    ]);
    // Nunca la categoría `company` (el CHECK de la tabla la rechazaría).
    expect(await count('news_feeds', `category = 'company'`)).toBe(0);
  });

  it('markFeedsUnavailable repetido no reescribe lo que ya está así (updated_at no se mueve)', async () => {
    await store.markFeedsUnavailable(MSG_NO_KEY, ago(10 * MINUTE));

    await store.markFeedsUnavailable(MSG_NO_KEY, NEWS_NOW);

    expect((await feedOf('crypto'))?.updated_at).toEqual(ago(10 * MINUTE));
  });

  it('restoreUnavailable devuelve a pendiente SOLO lo que dice exactamente MSG_NO_KEY', async () => {
    await store.markFeedsUnavailable(MSG_NO_KEY, ago(MINUTE));
    await store.closeFeed('merger', {
      status: 'unavailable',
      message: MSG_NO_PLAN,
      now: ago(MINUTE),
    });
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, message, requested_at) VALUES
         ($1, 'unavailable', $3, NULL), ($2, 'unavailable', $4, NULL)`,
      aaplId,
      msftId,
      MSG_NO_KEY,
      MSG_NO_PLAN,
    );
    const bystander = (await store.findInstrument('OLD'))!.id;
    await prisma.$executeRawUnsafe(
      `INSERT INTO news_status (instrument_id, status, message) VALUES ($1, 'error', $2)`,
      bystander,
      MSG_NO_KEY,
    );

    const restored = await store.restoreUnavailable(MSG_NO_KEY, NEWS_NOW);

    expect(restored).toEqual({ feeds: 3, instruments: 1 });
    expect(await feedOf('general')).toMatchObject({ status: 'pending', message: null });
    expect(await feedOf('merger')).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
    expect(await statusOf(aaplId)).toMatchObject({ status: 'pending', message: null });
    expect(await statusOf(msftId)).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
    // Con otro estado, aunque el mensaje coincida, tampoco.
    expect((await statusOf(bystander))?.status).toBe('error');
  });

  it('restoreUnavailable sin nada que recuperar devuelve ceros', async () => {
    expect(await store.restoreUnavailable(MSG_NO_KEY, NEWS_NOW)).toEqual({
      feeds: 0,
      instruments: 0,
    });
  });
});
