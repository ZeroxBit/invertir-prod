import { describe, expect, it } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import {
  CALENDAR_NOW,
  FakeCalendarQueue,
  FakeCalendarStore,
} from '../../test/helpers/earnings-calendar';
import { EarningsCalendarStartup } from './earnings-calendar-startup';
import { MSG_NO_KEY, MSG_NO_PLAN } from './messages';

function setup(hasKey: boolean) {
  const store = new FakeCalendarStore();
  const queue = new FakeCalendarQueue();
  const logger = recordingLogger();
  const startup = new EarningsCalendarStartup({
    store,
    queue,
    hasKey,
    logger,
    now: () => CALENDAR_NOW,
  });
  return { store, queue, logger, startup };
}

describe('EarningsCalendarStartup', () => {
  describe('sin clave de Finnhub', () => {
    it('deja el calendario unavailable con el mensaje de la clave y avisa; no programa ni encola nada', async () => {
      const { store, queue, logger, startup } = setup(false);

      await startup.run();

      expect(store.sync).toMatchObject({ status: 'unavailable', message: MSG_NO_KEY });
      expect(logger.text('warn')).toContain('FINNHUB_API_KEY no está definida');
      expect(queue.schedulers).toBe(0);
      expect(queue.passes).toBe(0);
    });

    it('un fallo de la BD se registra y no impide arrancar', async () => {
      const { store, logger, startup } = setup(false);
      store.markUnavailable = async () => {
        throw new Error('BD caída');
      };

      await expect(startup.run()).resolves.toBeUndefined();

      expect(logger.text('warn')).toContain(
        'No se pudo marcar el calendario de resultados como no disponible',
      );
    });
  });

  describe('con clave', () => {
    it('lo que quedó unavailable por la clave vuelve a pendiente', async () => {
      const { store, logger, startup } = setup(true);
      store.setSync({ status: 'unavailable', message: MSG_NO_KEY });

      await startup.run();

      expect(store.sync).toMatchObject({ status: 'pending', message: null });
      expect(logger.text('log')).toContain('Hay clave de Finnhub');
    });

    it('un unavailable por otro motivo (el plan) se queda como está', async () => {
      const { store, logger, startup } = setup(true);
      store.setSync({ status: 'unavailable', message: MSG_NO_PLAN });

      await startup.run();

      expect(store.sync).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
      expect(logger.messages).toHaveLength(0);
    });

    it('un ready o un error no se tocan', async () => {
      for (const status of ['ready', 'error'] as const) {
        const { store, startup } = setup(true);
        store.setSync({ status, message: status === 'error' ? MSG_NO_KEY : null });

        await startup.run();

        expect(store.sync?.status).toBe(status);
      }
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
      expect(queue.passes).toBe(1);
      expect(queue.events).toEqual(['scheduler', 'pass']);
    });

    it('un fallo de la cola se registra y no impide el resto del arranque', async () => {
      const { store, queue, logger, startup } = setup(true);
      store.setSync({ status: 'unavailable', message: MSG_NO_KEY });
      queue.failWith = new Error('Redis caído');

      await expect(startup.run()).resolves.toBeUndefined();

      expect(store.sync?.status).toBe('pending');
      expect(logger.text('warn')).toContain(
        'No se pudo registrar la descarga periódica del calendario de resultados',
      );
      expect(logger.text('warn')).toContain(
        'No se pudo encolar la pasada del calendario de resultados del arranque',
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
