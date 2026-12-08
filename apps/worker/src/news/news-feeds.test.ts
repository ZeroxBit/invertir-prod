import { FundamentalsError } from '@invertir/fundamentals';
import { NEWS_FEED_CATEGORIES } from '@invertir/shared';
import { describe, expect, it, vi } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import {
  article,
  articles,
  FakeNewsSource,
  FakeNewsStore,
  NEWS_NOW,
} from '../../test/helpers/news';
import { MSG_GENERIC, MSG_NO_KEY, MSG_NO_PLAN_CATEGORY } from './messages';
import { NewsFeedsRunner } from './news-feeds';

const DAY_MS = 86_400_000;
const MINUTE = 60_000;
const FIRST = { attempt: 1, attempts: 3 };
const LAST = { attempt: 3, attempts: 3 };

function setup(options: { source?: FakeNewsSource | null; now?: Date } = {}) {
  const store = new FakeNewsStore();
  const source = options.source === undefined ? new FakeNewsSource() : options.source;
  const logger = recordingLogger();
  const sleep = vi.fn(async () => undefined);
  let current = options.now ?? NEWS_NOW;
  const runner = new NewsFeedsRunner({ store, source, logger, now: () => current, sleep });
  return {
    store,
    source,
    logger,
    sleep,
    runner,
    advance: (ms: number) => {
      current = new Date(current.getTime() + ms);
    },
  };
}

const fetchedAgo = (minutes: number) => new Date(NEWS_NOW.getTime() - minutes * MINUTE);

/**
 * Todas las categorías con noticias: una lista vacía se pregunta dos veces (la espera de 2 s), y los
 * tests que cuentan peticiones necesitan que cada categoría cuente una.
 */
function withNews(source: FakeNewsSource): FakeNewsSource {
  NEWS_FEED_CATEGORIES.forEach((category, index) => {
    source.setMarket(category, articles(1000 + index * 10, 2));
  });
  return source;
}

describe('NewsFeedsRunner', () => {
  it('en frío descarga las cuatro categorías y las deja ready con fetched_at = ahora', async () => {
    const { store, source, runner } = setup();
    source!.setMarket('general', articles(1, 3));
    source!.setMarket('crypto', articles(10, 2));
    source!.setMarket('forex', articles(20, 1));
    source!.setMarket('merger', articles(30, 4));

    const outcome = await runner.run(FIRST);

    expect(source!.marketCalls).toEqual(['general', 'crypto', 'forex', 'merger']);
    expect(outcome.downloads.map((item) => [item.category, item.inserted])).toEqual([
      ['general', 3],
      ['crypto', 2],
      ['forex', 1],
      ['merger', 4],
    ]);
    for (const category of NEWS_FEED_CATEGORIES) {
      expect(store.feedOf(category)).toMatchObject({
        status: 'ready',
        message: null,
        fetchedAt: NEWS_NOW,
      });
    }
    expect(store.articles.size).toBe(10);
  });

  it('cada categoría guarda sus noticias con su categoría', async () => {
    const { store, source, runner } = setup();
    source!.setMarket('crypto', articles(10, 2));

    await runner.run(FIRST);

    expect(store.articles.get(10)?.category).toBe('crypto');
  });

  describe('qué categorías se piden', () => {
    it('solo las vencidas: nulo o de hace más de 9 minutos', async () => {
      const { store, source, runner } = setup({ source: withNews(new FakeNewsSource()) });
      store.setFeed('general', { status: 'ready', fetchedAt: fetchedAgo(5) });
      store.setFeed('crypto', { status: 'ready', fetchedAt: fetchedAgo(9) });
      store.setFeed('forex', { status: 'ready', fetchedAt: fetchedAgo(9.1) });
      store.setFeed('merger', { status: 'pending', fetchedAt: null });

      const outcome = await runner.run(FIRST);

      expect(source!.marketCalls).toEqual(['forex', 'merger']);
      expect(outcome.fresh).toEqual(['general', 'crypto']);
    });

    it('un reinicio (otra pasada enseguida) no repite ninguna petición', async () => {
      const { source, runner } = setup({ source: withNews(new FakeNewsSource()) });
      await runner.run(FIRST);
      expect(source!.marketCalls).toHaveLength(4);

      await runner.run(FIRST);

      expect(source!.marketCalls).toHaveLength(4);
    });

    it('pasados 10 minutos vuelve a pedirlas todas', async () => {
      const { source, runner, advance } = setup({ source: withNews(new FakeNewsSource()) });
      await runner.run(FIRST);

      advance(10 * MINUTE);
      await runner.run(FIRST);

      expect(source!.marketCalls).toHaveLength(8);
    });

    it('una categoría unavailable por el plan hace menos de 9 minutos no se repite en el reintento', async () => {
      const { store, source, runner } = setup();
      store.setFeed('merger', {
        status: 'unavailable',
        message: MSG_NO_PLAN_CATEGORY,
        fetchedAt: null,
        updatedAt: fetchedAgo(1),
      });

      await runner.run(FIRST);

      expect(source!.marketCalls).not.toContain('merger');
    });

    it('pasados 9 minutos, la unavailable por el plan se vuelve a intentar', async () => {
      const { store, source, runner } = setup();
      store.setFeed('merger', {
        status: 'unavailable',
        message: MSG_NO_PLAN_CATEGORY,
        fetchedAt: null,
        updatedAt: fetchedAgo(20),
      });

      await runner.run(FIRST);

      expect(source!.marketCalls).toContain('merger');
    });

    it('con clave, una unavailable por falta de clave se pide aunque sea reciente', async () => {
      const { store, source, runner } = setup();
      store.setFeed('general', {
        status: 'unavailable',
        message: MSG_NO_KEY,
        fetchedAt: null,
        updatedAt: fetchedAgo(1),
      });

      await runner.run(FIRST);

      expect(source!.marketCalls).toContain('general');
    });
  });

  describe('estados', () => {
    it('una categoría ya ready sigue ready mientras se refresca (sin parpadeo)', async () => {
      const { store, source, runner } = setup();
      store.setFeed('general', { status: 'ready', fetchedAt: fetchedAgo(15) });
      source!.setMarket('general', articles(1, 2));

      await runner.run(FIRST);

      expect(store.feedLog.filter((item) => item.category === 'general')).toEqual([
        { category: 'general', status: 'ready' },
      ]);
    });

    it('una categoría que no estaba ready pasa por loading', async () => {
      const { store, runner } = setup();

      await runner.run(FIRST);

      expect(store.feedLog.filter((item) => item.category === 'crypto')).toEqual([
        { category: 'crypto', status: 'loading' },
        { category: 'crypto', status: 'ready' },
      ]);
    });
  });

  describe('lista vacía', () => {
    it('una lista vacía pasajera: espera 2 s, pregunta otra vez y guarda lo que llegue', async () => {
      const { store, source, runner, sleep } = setup();
      source!.setMarket('general', [], articles(1, 3));

      const outcome = await runner.run(FIRST);

      expect(source!.marketCallsOf('general')).toBe(2);
      expect(sleep).toHaveBeenCalledWith(2000);
      expect(outcome.downloads[0]).toMatchObject({ category: 'general', inserted: 3 });
      expect(store.articles.size).toBe(3);
    });

    it('si sigue vacía la acepta: ready, y no borra lo que había', async () => {
      const { store, source, runner } = setup();
      store.articles.set(99, { ...article(99), id: 99, category: 'general' });
      source!.setMarket('general');

      await runner.run(FIRST);

      expect(source!.marketCallsOf('general')).toBe(2);
      expect(store.feedOf('general')).toMatchObject({ status: 'ready', fetchedAt: NEWS_NOW });
      expect(store.articles.has(99)).toBe(true);
    });
  });

  describe('fallo parcial', () => {
    it('cada categoría es independiente: las demás se guardan y el job se relanza', async () => {
      const { store, source, runner, logger } = setup();
      const error = new FundamentalsError('network', 'sin red');
      source!.setMarket('general', articles(1, 2));
      source!.setMarket('crypto', error);
      source!.setMarket('forex', articles(20, 2));
      source!.setMarket('merger', articles(30, 2));

      await expect(runner.run(FIRST)).rejects.toBe(error);

      expect(store.feedOf('general')?.status).toBe('ready');
      expect(store.feedOf('forex')?.status).toBe('ready');
      expect(store.feedOf('merger')?.status).toBe('ready');
      // La que falló queda a la espera del reintento, sin marcarse como error todavía.
      expect(store.feedOf('crypto')?.status).toBe('loading');
      expect(logger.text('warn')).toContain('Noticias crypto: la descarga falló (intento 1 de 3');
    });

    it('el reintento solo repite la que faltó', async () => {
      const { source, runner } = setup({ source: withNews(new FakeNewsSource()) });
      source!.setMarket('crypto', new FundamentalsError('network', 'x'), articles(10, 2));

      await expect(runner.run(FIRST)).rejects.toThrow();
      expect(source!.marketCalls).toEqual(['general', 'crypto', 'forex', 'merger']);

      const outcome = await runner.run({ attempt: 2, attempts: 3 });

      expect(source!.marketCalls.slice(4)).toEqual(['crypto']);
      expect(outcome.downloads.map((item) => item.category)).toEqual(['crypto']);
      expect(outcome.fresh).toEqual(['general', 'forex', 'merger']);
    });

    it('en el último intento la que falla queda en error con mensaje de usuario y conserva fetched_at', async () => {
      const { store, source, runner } = setup();
      store.setFeed('crypto', { status: 'ready', fetchedAt: fetchedAgo(30) });
      const before = store.feedOf('crypto')?.fetchedAt;
      source!.setMarket('crypto', new FundamentalsError('network', 'sin red'));

      const outcome = await runner.run(LAST);

      expect(outcome.failed).toEqual(['crypto']);
      expect(store.feedOf('crypto')).toMatchObject({ status: 'error', message: MSG_GENERIC });
      expect(store.feedOf('crypto')?.fetchedAt).toEqual(before);
      // Las demás categorías no se ven afectadas.
      expect(store.feedOf('general')?.status).toBe('ready');
    });

    it('un fallo definitivo (plan) no se reintenta: unavailable en esa categoría y el job termina', async () => {
      const { store, source, runner } = setup();
      source!.setMarket('merger', new FundamentalsError('plan', 'x', { status: 403 }));

      const outcome = await runner.run(FIRST);

      expect(outcome.failed).toEqual(['merger']);
      expect(store.feedOf('merger')).toMatchObject({
        status: 'unavailable',
        message: MSG_NO_PLAN_CATEGORY,
      });
      expect(store.feedOf('general')?.status).toBe('ready');
    });

    it('si no se puede ni anotar el fallo, el job no se rompe', async () => {
      const { store, source, runner, logger } = setup();
      source!.setMarket('merger', new FundamentalsError('plan', 'x', { status: 403 }));
      store.failCloseFeedWith = new Error('BD caída');

      await expect(runner.run(FIRST)).resolves.toBeDefined();

      expect(logger.text('warn')).toContain('no se pudo anotar el fallo');
    });

    it('una noticia que la BD no admite no tumba el lote ni el job', async () => {
      const { store, source, runner, logger } = setup();
      source!.setMarket('general', [article(1), article(2, { url: 'x' }), article(3)]);

      await runner.run(FIRST);

      expect([...store.articles.keys()].sort()).toEqual([1, 3]);
      expect(logger.text('warn')).toContain('se descartan 1 que no cumplen');
    });
  });

  describe('retención', () => {
    it('al final de cada pasada borra lo anterior a 30 días', async () => {
      const { store, runner, logger } = setup();
      store.articles.set(1, {
        ...article(1, { publishedAt: new Date(NEWS_NOW.getTime() - 31 * DAY_MS) }),
        id: 1,
        category: 'general',
      });
      store.articles.set(2, { ...article(2), id: 2, category: 'general' });

      const outcome = await runner.run(FIRST);

      expect(outcome.deleted).toBe(1);
      expect([...store.articles.keys()]).toEqual([2]);
      expect(logger.text('log')).toContain('1 antiguas borradas');
    });

    it('borra también si todas las categorías estaban al día (no se descargó nada)', async () => {
      const { store, source, runner } = setup();
      for (const category of NEWS_FEED_CATEGORIES) {
        store.setFeed(category, { status: 'ready', fetchedAt: fetchedAgo(1) });
      }
      store.articles.set(1, {
        ...article(1, { publishedAt: new Date(NEWS_NOW.getTime() - 40 * DAY_MS) }),
        id: 1,
        category: 'general',
      });

      const outcome = await runner.run(FIRST);

      expect(source!.marketCalls).toHaveLength(0);
      expect(outcome.deleted).toBe(1);
    });

    it('un fallo al borrar se registra y no hace fallar el job', async () => {
      const { store, runner, logger } = setup();
      store.failDeleteWith = new Error('permission denied');

      await expect(runner.run(FIRST)).resolves.toBeDefined();

      expect(logger.text('warn')).toContain('No se pudieron borrar las noticias antiguas');
      expect(store.feedOf('general')?.status).toBe('ready');
    });

    it('las ya caducadas ni se guardan', async () => {
      const { store, source, runner } = setup();
      source!.setMarket('general', [
        article(1),
        article(2, { publishedAt: new Date(NEWS_NOW.getTime() - 45 * DAY_MS) }),
      ]);

      await runner.run(FIRST);

      expect([...store.articles.keys()]).toEqual([1]);
    });
  });

  describe('sin clave de Finnhub', () => {
    it('ninguna petición: las cuatro categorías unavailable con el mensaje de la clave', async () => {
      const { store, runner } = setup({ source: null });

      const outcome = await runner.run(FIRST);

      expect(outcome.downloads).toEqual([]);
      for (const category of NEWS_FEED_CATEGORIES) {
        expect(store.feedOf(category)).toMatchObject({
          status: 'unavailable',
          message: MSG_NO_KEY,
        });
      }
    });

    it('repetir la pasada no reescribe lo que ya está así', async () => {
      const { store, runner } = setup({ source: null });
      await runner.run(FIRST);
      const writes = store.feedLog.length;

      await runner.run(FIRST);

      expect(store.feedLog).toHaveLength(writes);
    });
  });

  describe('registro', () => {
    it('una sola línea por pasada con las nuevas de cada categoría', async () => {
      const { source, runner, logger } = setup();
      source!.setMarket('general', articles(1, 3));
      source!.setMarket('crypto', articles(10, 2));

      await runner.run(FIRST);

      expect(logger.text('log').split('\n')).toEqual([
        'Noticias generales: general +3, crypto +2, forex +0, merger +0',
      ]);
    });

    it('sin ruido si no cambió nada', async () => {
      const { source, runner, logger, advance } = setup();
      source!.setMarket('general', articles(1, 3));
      await runner.run(FIRST);
      logger.messages.length = 0;

      // Diez minutos después Finnhub devuelve lo mismo: ninguna nueva.
      advance(10 * MINUTE);
      await runner.run(FIRST);

      expect(logger.messages).toHaveLength(0);
    });

    it('nombra las categorías que fallaron', async () => {
      const { source, runner, logger } = setup();
      source!.setMarket('forex', new FundamentalsError('plan', 'x', { status: 403 }));

      await runner.run(FIRST);

      expect(logger.text('log')).toContain('con fallos: forex');
    });

    it('no deja la clave, el texto del proveedor ni direcciones en el log', async () => {
      const { source, runner, logger, store } = setup();
      source!.setMarket(
        'general',
        new FundamentalsError('network', 'https://finnhub.io/api/v1/news?token=SECRET_TOKEN_123'),
      );

      await expect(runner.run(FIRST)).rejects.toThrow();
      await runner.run(LAST);

      const visible = `${logger.text()}\n${store.feedOf('general')?.message}`;
      expect(visible).not.toContain('SECRET_TOKEN_123');
      expect(visible).not.toContain('https://');
    });
  });
});
