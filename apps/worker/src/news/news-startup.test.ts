import { describe, expect, it } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import { FakeNewsQueue, FakeNewsStore, NEWS_NOW } from '../../test/helpers/news';
import { MSG_AUTH, MSG_NO_KEY, MSG_NO_PLAN } from './messages';
import { NewsStartup } from './news-startup';

function setup(hasKey: boolean) {
  const store = new FakeNewsStore();
  store.now = NEWS_NOW;
  const queue = new FakeNewsQueue();
  const logger = recordingLogger();
  const startup = new NewsStartup({ store, queue, hasKey, logger, now: () => NEWS_NOW });
  return { store, queue, logger, startup };
}

describe('NewsStartup', () => {
  describe('sin clave de Finnhub', () => {
    it('deja las cuatro categorías unavailable con el mensaje de la clave y avisa', async () => {
      const { store, queue, logger, startup } = setup(false);

      await startup.run();

      for (const category of ['general', 'crypto', 'forex', 'merger'] as const) {
        expect(store.feedOf(category)).toMatchObject({
          status: 'unavailable',
          message: MSG_NO_KEY,
        });
      }
      expect(logger.text('warn')).toContain('FINNHUB_API_KEY no está definida');
      // Sin clave no se programa ni se encola nada.
      expect(queue.schedulers).toBe(0);
      expect(queue.feedsPasses).toBe(0);
    });

    it('no toca lo que ya estaba unavailable por otro motivo (solo categorías, sin valores)', async () => {
      const { store, startup } = setup(false);
      store.addInstrument('AAPL');
      store.setStatus('AAPL', { status: 'unavailable', message: MSG_NO_PLAN });

      await startup.run();

      expect(store.statusOf('AAPL')).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
    });

    it('un fallo de la BD se registra y no impide arrancar', async () => {
      const { store, logger, startup } = setup(false);
      store.markFeedsUnavailable = async () => {
        throw new Error('BD caída');
      };

      await expect(startup.run()).resolves.toBeUndefined();

      expect(logger.text('warn')).toContain('No se pudo marcar las noticias como no disponibles');
    });
  });

  describe('con clave', () => {
    it('vuelve a pendientes lo que quedó unavailable por la clave (y solo eso)', async () => {
      const { store, logger, startup } = setup(true);
      store.setFeed('general', { status: 'unavailable', message: MSG_NO_KEY });
      store.setFeed('crypto', { status: 'unavailable', message: MSG_NO_KEY });
      store.setFeed('forex', { status: 'unavailable', message: MSG_NO_PLAN });
      store.setFeed('merger', { status: 'ready', fetchedAt: NEWS_NOW });
      store.addInstrument('AAPL');
      store.setStatus('AAPL', { status: 'unavailable', message: MSG_NO_KEY });
      store.addInstrument('MSFT');
      store.setStatus('MSFT', { status: 'unavailable', message: MSG_NO_PLAN });
      store.addInstrument('NVDA');
      store.setStatus('NVDA', { status: 'error', message: MSG_AUTH });

      await startup.run();

      expect(store.feedOf('general')).toMatchObject({ status: 'pending', message: null });
      expect(store.feedOf('crypto')).toMatchObject({ status: 'pending', message: null });
      expect(store.feedOf('forex')).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
      expect(store.feedOf('merger')?.status).toBe('ready');
      expect(store.statusOf('AAPL')).toMatchObject({ status: 'pending', message: null });
      expect(store.statusOf('MSFT')).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
      expect(store.statusOf('NVDA')).toMatchObject({ status: 'error', message: MSG_AUTH });
      expect(logger.text('log')).toContain('vuelven a pendientes 2 categorías y 1 valores');
    });

    it('sin nada que recuperar no dice nada', async () => {
      const { logger, startup } = setup(true);

      await startup.run();

      expect(logger.messages).toHaveLength(0);
    });

    it('registra el job periódico y luego encola UNA pasada (sin lanzar de más)', async () => {
      const { queue, startup } = setup(true);

      await startup.run();

      expect(queue.schedulers).toBe(1);
      expect(queue.feedsPasses).toBe(1);
      expect(queue.events).toEqual(['scheduler', 'pass']);
    });

    it('un fallo de la cola se registra y no impide el resto del arranque', async () => {
      const { store, queue, logger, startup } = setup(true);
      store.setFeed('general', { status: 'unavailable', message: MSG_NO_KEY });
      queue.failWith = new Error('Redis caído');

      await expect(startup.run()).resolves.toBeUndefined();

      expect(store.feedOf('general')?.status).toBe('pending');
      expect(logger.text('warn')).toContain(
        'No se pudo registrar la descarga periódica de noticias',
      );
      expect(logger.text('warn')).toContain(
        'No se pudo encolar la pasada de noticias del arranque',
      );
    });

    it('un fallo al recuperar no impide registrar la descarga periódica', async () => {
      const { store, queue, startup } = setup(true);
      store.restoreUnavailable = async () => {
        throw new Error('BD caída');
      };

      await startup.run();

      expect(queue.events).toEqual(['scheduler', 'pass']);
    });
  });
});
