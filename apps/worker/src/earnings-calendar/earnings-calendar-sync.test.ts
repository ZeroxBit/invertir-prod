import { FundamentalsError } from '@invertir/fundamentals';
import { describe, expect, it, vi } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import {
  CALENDAR_NOW,
  event,
  eventsOnDay,
  FakeCalendarSource,
  FakeCalendarStore,
} from '../../test/helpers/earnings-calendar';
import { EarningsCalendarRunner } from './earnings-calendar-sync';
import { MSG_AUTH, MSG_GENERIC, MSG_NO_KEY, MSG_NO_PLAN } from './messages';

const MINUTE = 60_000;
const FIRST = { attempt: 1, attempts: 3 };
const LAST = { attempt: 3, attempts: 3 };

/** La ventana de CALENDAR_NOW (2026-12-09): del 18 nov 2026 al 10 mar 2027, en 9 trozos. */
const WINDOW = { from: '2026-11-18', to: '2027-03-10' };
const CHUNKS: Array<[string, string]> = [
  ['2026-11-18', '2026-12-01'],
  ['2026-12-02', '2026-12-15'],
  ['2026-12-16', '2026-12-29'],
  ['2026-12-30', '2027-01-12'],
  ['2027-01-13', '2027-01-26'],
  ['2027-01-27', '2027-02-09'],
  ['2027-02-10', '2027-02-23'],
  ['2027-02-24', '2027-03-09'],
  ['2027-03-10', '2027-03-10'],
];

function setup(options: { source?: FakeCalendarSource | null; now?: Date } = {}) {
  const store = new FakeCalendarStore();
  const source = options.source === undefined ? new FakeCalendarSource() : options.source;
  const logger = recordingLogger();
  const sleep = vi.fn(async () => undefined);
  const now = options.now ?? CALENDAR_NOW;
  const runner = new EarningsCalendarRunner({ store, source, logger, now: () => now, sleep });
  return { store, source, logger, sleep, runner };
}

const minutesAgo = (minutes: number) => new Date(CALENDAR_NOW.getTime() - minutes * MINUTE);

/** Una respuesta de Finnhub con un tope pequeño: con más filas que `cap` se trunca. */
function withCap(source: FakeCalendarSource, cap: number): FakeCalendarSource {
  source.cap = cap;
  return source;
}

describe('EarningsCalendarRunner', () => {
  describe('pasada completa', () => {
    it('pide la ventana de hoy − 21 a hoy + 91 en 9 trozos de 14 días, en orden', async () => {
      const { source, runner } = setup();

      await runner.run(FIRST);

      expect(source!.calls.map((call) => [call.from, call.to])).toEqual(CHUNKS);
    });

    it('guarda lo descargado y deja ready con fetched_at y el rango cubierto', async () => {
      const source = new FakeCalendarSource([
        event('AAPL', '2026-11-20'),
        event('MSFT', '2026-12-09'),
        event('NVDA', '2027-03-10'),
      ]);
      const { store, runner } = setup({ source });

      const outcome = await runner.run(FIRST);

      expect(outcome).toMatchObject({ status: 'ready', events: 3, requests: 9, splits: 0 });
      expect(store.list().map((item) => item.symbol)).toEqual(['AAPL', 'MSFT', 'NVDA']);
      expect(store.sync).toMatchObject({
        status: 'ready',
        message: null,
        fetchedAt: CALENDAR_NOW,
        coveredFrom: WINDOW.from,
        coveredTo: WINDOW.to,
      });
      expect(store.finishCalls).toEqual([
        { now: CALENDAR_NOW, window: WINDOW, retentionFloor: '2026-09-10' },
      ]);
    });

    it('pasa por loading al empezar si no estaba ready', async () => {
      const { store, runner } = setup();

      await runner.run(FIRST);

      expect(store.statusLog).toEqual(['loading', 'ready']);
    });

    it('si ya estaba ready, sigue en ready mientras descarga (la web no parpadea cada hora)', async () => {
      const { store, runner } = setup();
      store.setSync({ status: 'ready', fetchedAt: minutesAgo(90), coveredFrom: '2026-11-17' });

      await runner.run(FIRST);

      expect(store.statusLog).toEqual(['ready']);
      expect(store.sync?.fetchedAt).toEqual(CALENDAR_NOW);
    });

    it('un mismo (símbolo, día) que llega repetido se guarda una vez', async () => {
      const source = new FakeCalendarSource();
      source.handler = (range) =>
        range.from === '2026-12-02'
          ? {
              events: [
                event('AAPL', '2026-12-09'),
                event('AAPL', '2026-12-09', { epsEstimate: 7 }),
              ],
              received: 2,
              truncated: false,
            }
          : undefined;
      const { store, runner } = setup({ source });

      await runner.run(FIRST);

      expect(store.list()).toHaveLength(1);
      expect(store.list()[0]?.epsEstimate).toBe(1.2);
    });
  });

  describe('cuándo toca descargar', () => {
    it('un calendario descargado hace menos de 55 minutos no se vuelve a pedir (reinicio o reintento)', async () => {
      const { store, source, logger, runner } = setup();
      store.setSync({ status: 'ready', fetchedAt: minutesAgo(30), coveredFrom: WINDOW.from });

      const outcome = await runner.run(FIRST);

      expect(outcome.status).toBe('skipped');
      expect(source!.calls).toHaveLength(0);
      expect(store.statusLog).toHaveLength(0);
      // Sin ruido.
      expect(logger.messages).toHaveLength(0);
      expect(store.deleteBeforeCalls).toHaveLength(0);
    });

    it('el límite son 55 minutos: con 55 exactos no toca, con 56 sí', async () => {
      const exact = setup();
      exact.store.setSync({ status: 'ready', fetchedAt: minutesAgo(55) });
      await exact.runner.run(FIRST);
      expect(exact.source!.calls).toHaveLength(0);

      const over = setup();
      over.store.setSync({ status: 'ready', fetchedAt: minutesAgo(56) });
      await over.runner.run(FIRST);
      expect(over.source!.calls).toHaveLength(9);
    });

    it('sin fila de estado, o con fetched_at nulo, descarga', async () => {
      const first = setup();
      await first.runner.run(FIRST);
      expect(first.source!.calls).toHaveLength(9);

      const second = setup();
      second.store.setSync({ status: 'pending', fetchedAt: null });
      await second.runner.run(FIRST);
      expect(second.source!.calls).toHaveLength(9);
    });

    it('un estado que no es ready descarga aunque fetched_at sea reciente (loading atascado, error)', async () => {
      for (const status of ['loading', 'error', 'pending'] as const) {
        const { store, source, runner } = setup();
        store.setSync({
          status,
          fetchedAt: minutesAgo(5),
          message: status === 'error' ? 'x' : null,
        });

        await runner.run(FIRST);

        expect(source!.calls, status).toHaveLength(9);
        expect(store.sync?.status).toBe('ready');
      }
    });

    it('un unavailable por el plan de hace menos de 55 minutos no se repite; pasado ese tiempo, sí', async () => {
      const recent = setup();
      recent.store.setSync({
        status: 'unavailable',
        message: MSG_NO_PLAN,
        updatedAt: minutesAgo(10),
      });
      await recent.runner.run(FIRST);
      expect(recent.source!.calls).toHaveLength(0);

      const old = setup();
      old.store.setSync({ status: 'unavailable', message: MSG_NO_PLAN, updatedAt: minutesAgo(70) });
      await old.runner.run(FIRST);
      expect(old.source!.calls).toHaveLength(9);
    });

    it('un unavailable por falta de clave se descarga (ya hay clave) aunque sea reciente', async () => {
      const { store, source, runner } = setup();
      store.setSync({ status: 'unavailable', message: MSG_NO_KEY, updatedAt: minutesAgo(1) });

      await runner.run(FIRST);

      expect(source!.calls).toHaveLength(9);
    });
  });

  describe('trozos adaptativos', () => {
    it('un trozo truncado se parte en dos mitades y se piden las dos', async () => {
      // 6 filas en el trozo del 2 al 15 de diciembre con un tope de 5: truncado, hay que partir.
      const source = withCap(
        new FakeCalendarSource([
          ...eventsOnDay('2026-12-03', 3, 'A'),
          ...eventsOnDay('2026-12-10', 3, 'B'),
        ]),
        5,
      );
      const { store, runner } = setup({ source });

      const outcome = await runner.run(FIRST);

      expect(source.callsOf('2026-12-02', '2026-12-15')).toBe(1);
      expect(source.callsOf('2026-12-02', '2026-12-08')).toBe(1);
      expect(source.callsOf('2026-12-09', '2026-12-15')).toBe(1);
      expect(outcome).toMatchObject({ requests: 11, splits: 1, events: 6 });
      // Lo recibido del trozo truncado se descartó (le faltaban filas): están las 6, de las mitades.
      expect(store.list()).toHaveLength(6);
      expect(outcome.truncatedDays).toEqual([]);
    });

    it('un día que sigue truncado: parte recursivamente hasta 1 día, lo acepta y avisa', async () => {
      // 4 filas el mismo día con un tope de 3: ni un trozo de un día cabe. Finnhub da las 3 últimas.
      const source = withCap(new FakeCalendarSource(eventsOnDay('2026-12-09', 4)), 3);
      const { store, logger, runner } = setup({ source });

      const outcome = await runner.run(FIRST);

      // 14 días → 7 + 7; 9–15 → 4 + 3; 9–12 → 2 + 2; 9–10 → 1 + 1; el 9 sigue truncado.
      const requested = source.calls
        .filter((call) => call.from >= '2026-12-02' && call.to <= '2026-12-15')
        .map((call) => `${call.from}..${call.to}`);
      expect(requested).toEqual([
        '2026-12-02..2026-12-15',
        '2026-12-02..2026-12-08',
        '2026-12-09..2026-12-15',
        '2026-12-09..2026-12-12',
        '2026-12-09..2026-12-10',
        '2026-12-09..2026-12-09',
        '2026-12-10..2026-12-10',
        '2026-12-11..2026-12-12',
        '2026-12-13..2026-12-15',
      ]);
      expect(outcome.splits).toBe(4);
      expect(outcome.truncatedDays).toEqual(['2026-12-09']);
      expect(store.list()).toHaveLength(3); // las 3 que dio Finnhub
      expect(logger.text('warn')).toContain('el 9 dic sigue truncado con un solo día');
      expect(logger.text('log')).toContain('1 día truncado');
    });

    it('un trozo que no llega al tope no se parte', async () => {
      const source = withCap(new FakeCalendarSource(eventsOnDay('2026-12-09', 4)), 5);
      const { runner } = setup({ source });

      const outcome = await runner.run(FIRST);

      expect(outcome.splits).toBe(0);
      expect(source.calls).toHaveLength(9);
    });

    it('con el tope exacto de Finnhub (1,500 filas) se parte', async () => {
      const source = new FakeCalendarSource([
        ...eventsOnDay('2026-12-03', 800, 'A'),
        ...eventsOnDay('2026-12-10', 800, 'B'),
      ]);
      const { store, runner } = setup({ source });

      const outcome = await runner.run(FIRST);

      expect(outcome.splits).toBe(1);
      expect(store.list()).toHaveLength(1600);
    });
  });

  describe('sustitución por trozo', () => {
    it('una empresa que cambia de fecha no deja la fila vieja', async () => {
      const source = new FakeCalendarSource([event('AAPL', '2026-12-12')]);
      const { store, runner } = setup({ source });
      store.put(event('AAPL', '2026-12-05'), event('MSFT', '2026-12-05'));
      source.world.push(event('MSFT', '2026-12-05'));

      await runner.run(FIRST);

      expect(store.datesOf('AAPL')).toEqual(['2026-12-12']);
      expect(store.datesOf('MSFT')).toEqual(['2026-12-05']);
    });

    it('una fila que Finnhub ya no da en las fechas del trozo se borra', async () => {
      const source = new FakeCalendarSource([event('MSFT', '2026-12-06')]);
      const { store, runner } = setup({ source });
      store.put(event('AAPL', '2026-12-05'));

      await runner.run(FIRST);

      // El trozo no vino vacío (trae a MSFT), así que sustituye lo guardado y AAPL desaparece.
      expect(store.list().map((item) => item.symbol)).toEqual(['MSFT']);
    });

    it('las fechas fuera de la ventana (anteriores, dentro de la retención) no se tocan', async () => {
      const source = new FakeCalendarSource([event('AAPL', '2026-12-09')]);
      const { store, runner } = setup({ source });
      store.put(event('OLD', '2026-10-15')); // más antiguo que la ventana, dentro de la retención

      await runner.run(FIRST);

      expect(store.datesOf('OLD')).toEqual(['2026-10-15']);
      expect(store.datesOf('AAPL')).toEqual(['2026-12-09']);
    });

    it('cada trozo se guarda en su propia sustitución', async () => {
      const source = new FakeCalendarSource([
        event('AAPL', '2026-11-20'),
        event('MSFT', '2026-12-09'),
      ]);
      const { store, runner } = setup({ source });

      await runner.run(FIRST);

      expect(store.replaceCalls.map((call) => [call.range.from, call.count])).toEqual([
        ['2026-11-18', 1],
        ['2026-12-02', 1],
      ]);
    });

    it('descarta las filas inválidas del trozo y avisa; las demás se guardan', async () => {
      const source = new FakeCalendarSource();
      source.handler = (range) =>
        range.from === '2026-12-02'
          ? {
              events: [
                event('AAPL', '2026-12-09'),
                event('bad symbol', '2026-12-09'),
                event('MSFT', '2026-12-10', { revenueEstimate: -5 }),
              ],
              received: 3,
              truncated: false,
            }
          : undefined;
      const { store, logger, runner } = setup({ source });

      await runner.run(FIRST);

      expect(store.list().map((item) => item.symbol)).toEqual(['AAPL']);
      expect(logger.text('warn')).toContain('se descartan 2 filas que no cumplen');
    });
  });

  describe('trozos vacíos', () => {
    it('un trozo vacío SIN filas guardadas no espera ni pregunta otra vez', async () => {
      const { source, sleep, runner } = setup();

      await runner.run(FIRST);

      expect(source!.calls).toHaveLength(9);
      expect(sleep).not.toHaveBeenCalled();
    });

    it('un trozo vacío CON filas guardadas: espera 2 s, pregunta otra vez y sustituye si llegan datos', async () => {
      const source = new FakeCalendarSource();
      source.handler = (range, call) => {
        // El trozo del 2 al 15 de diciembre viene vacío la primera vez (pasajero) y bien la segunda.
        if (range.from !== '2026-12-02') return undefined;
        return call <= 2
          ? { events: [], received: 0, truncated: false }
          : { events: [event('AAPL', '2026-12-09')], received: 1, truncated: false };
      };
      const { store, sleep, runner } = setup({ source });
      store.put(event('OLD', '2026-12-04'));

      const outcome = await runner.run(FIRST);

      expect(sleep).toHaveBeenCalledExactlyOnceWith(2000);
      expect(source.callsOf('2026-12-02', '2026-12-15')).toBe(2);
      expect(store.list().map((item) => item.symbol)).toEqual(['AAPL']);
      expect(outcome.keptEmpty).toEqual([]);
    });

    it('si sigue vacío NO borra nada y lo anota en el log', async () => {
      const { store, source, sleep, logger, runner } = setup();
      store.put(event('AAPL', '2026-12-09'), event('MSFT', '2026-12-10'));

      const outcome = await runner.run(FIRST);

      expect(store.list()).toHaveLength(2);
      expect(source!.callsOf('2026-12-02', '2026-12-15')).toBe(2);
      expect(sleep).toHaveBeenCalledOnce();
      expect(outcome.keptEmpty).toEqual([{ from: '2026-12-02', to: '2026-12-15' }]);
      expect(logger.text('warn')).toContain(
        'del 2 dic al 15 dic viene vacío y la BD tiene filas ahí; no se borra nada',
      );
      expect(logger.text('log')).toContain('1 trozo vacío sin tocar');
      // El calendario queda ready igualmente: es lo que dice Finnhub.
      expect(store.sync?.status).toBe('ready');
    });
  });

  describe('retención', () => {
    it('al final borra lo anterior a hoy − 90 días', async () => {
      const { store, runner } = setup();
      store.put(event('OLD', '2026-09-09'), event('EDGE', '2026-09-10'));

      const outcome = await runner.run(FIRST);

      expect(store.deleteBeforeCalls).toEqual(['2026-09-10']);
      expect(outcome.deleted).toBe(1);
      expect(store.datesOf('OLD')).toEqual([]);
      expect(store.datesOf('EDGE')).toEqual(['2026-09-10']);
    });

    it('un fallo al borrar se registra y no hace fallar el job', async () => {
      const { store, logger, runner } = setup();
      store.failDeleteWith = new Error('permission denied');

      const outcome = await runner.run(FIRST);

      expect(outcome.status).toBe('ready');
      expect(logger.text('warn')).toContain('no se pudieron borrar las filas antiguas');
    });

    it('también se aplica cuando la pasada falla a medias', async () => {
      const source = new FakeCalendarSource();
      source.handler = (_range, call) =>
        call === 3 ? new FundamentalsError('plan', 'x') : undefined;
      const { store, runner } = setup({ source });

      await runner.run(FIRST);

      expect(store.deleteBeforeCalls).toEqual(['2026-09-10']);
    });
  });

  describe('estado y rango cubierto', () => {
    it('covered_from es el menor entre el anterior y el inicio de la ventana', async () => {
      const { store, runner } = setup();
      store.setSync({ status: 'ready', fetchedAt: minutesAgo(90), coveredFrom: '2026-11-10' });

      await runner.run(FIRST);

      expect(store.sync?.coveredFrom).toBe('2026-11-10');
      expect(store.sync?.coveredTo).toBe('2027-03-10');
    });

    it('covered_from nunca es anterior al límite de retención', async () => {
      const { store, runner } = setup();
      store.setSync({ status: 'ready', fetchedAt: minutesAgo(90), coveredFrom: '2026-08-01' });

      await runner.run(FIRST);

      expect(store.sync?.coveredFrom).toBe('2026-09-10');
    });

    it('si el anterior es posterior al inicio de la ventana, gana el inicio de la ventana', async () => {
      const { store, runner } = setup();
      store.setSync({ status: 'ready', fetchedAt: minutesAgo(90), coveredFrom: '2026-12-01' });

      await runner.run(FIRST);

      expect(store.sync?.coveredFrom).toBe('2026-11-18');
    });
  });

  describe('fallos', () => {
    it('un fallo transitorio con intentos pendientes se relanza y los trozos ya guardados se quedan', async () => {
      const error = new FundamentalsError('network', 'sin red');
      const source = new FakeCalendarSource([
        event('AAPL', '2026-11-20'),
        event('MSFT', '2026-12-09'),
      ]);
      source.handler = (range) => (range.from === '2026-12-16' ? error : undefined);
      const { store, logger, runner } = setup({ source });

      await expect(runner.run(FIRST)).rejects.toBe(error);

      expect(store.list().map((item) => item.symbol)).toEqual(['AAPL', 'MSFT']);
      // Para al primer error: no sigue pidiendo trozos.
      expect(source.calls).toHaveLength(3);
      expect(store.sync?.status).toBe('loading');
      expect(store.sync?.fetchedAt).toBeNull();
      expect(logger.text('warn')).toContain('intento 1 de 3, se reintentará');
    });

    it('si estaba ready, un fallo reintentable lo deja ready (conserva fetched_at y covered_*)', async () => {
      const source = new FakeCalendarSource();
      source.handler = () => new FundamentalsError('network', 'x');
      const { store, runner } = setup({ source });
      store.setSync({
        status: 'ready',
        fetchedAt: minutesAgo(90),
        coveredFrom: '2026-11-10',
        coveredTo: '2027-03-09',
      });

      await expect(runner.run(FIRST)).rejects.toThrow();

      expect(store.sync).toMatchObject({
        status: 'ready',
        fetchedAt: minutesAgo(90),
        coveredFrom: '2026-11-10',
        coveredTo: '2027-03-09',
      });
    });

    it('el reintento que sale bien deja ready', async () => {
      const source = new FakeCalendarSource();
      source.handler = (_range, call) =>
        call === 2 ? new FundamentalsError('network', 'x') : undefined;
      const { store, runner } = setup({ source });

      await expect(runner.run(FIRST)).rejects.toThrow();
      const outcome = await runner.run({ attempt: 2, attempts: 3 });

      expect(outcome.status).toBe('ready');
      expect(store.sync).toMatchObject({ status: 'ready', message: null, fetchedAt: CALENDAR_NOW });
    });

    it('en el último intento, error con mensaje de usuario; conserva fetched_at, covered_* y lo guardado', async () => {
      const source = new FakeCalendarSource([event('AAPL', '2026-11-20')]);
      source.handler = (range) =>
        range.from === '2026-12-16' ? new FundamentalsError('network', 'sin red') : undefined;
      const { store, runner } = setup({ source });
      store.setSync({
        status: 'ready',
        fetchedAt: minutesAgo(90),
        coveredFrom: '2026-11-10',
        coveredTo: '2027-03-09',
      });

      const outcome = await runner.run(LAST);

      expect(outcome.status).toBe('error');
      expect(store.sync).toMatchObject({
        status: 'error',
        message: MSG_GENERIC,
        fetchedAt: minutesAgo(90),
        coveredFrom: '2026-11-10',
        coveredTo: '2027-03-09',
      });
      expect(store.datesOf('AAPL')).toEqual(['2026-11-20']);
    });

    it('plan (403): unavailable al primer intento, con una sola petición', async () => {
      const source = new FakeCalendarSource();
      source.handler = () => new FundamentalsError('plan', 'x', { status: 403 });
      const { store, runner } = setup({ source });

      const outcome = await runner.run(FIRST);

      expect(outcome.status).toBe('unavailable');
      expect(source.calls).toHaveLength(1);
      expect(store.sync).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
    });

    it('bad_request: unavailable con el mismo mensaje del plan', async () => {
      const source = new FakeCalendarSource();
      source.handler = () => new FundamentalsError('bad_request', 'x');
      const { store, runner } = setup({ source });

      await runner.run(FIRST);

      expect(store.sync).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
    });

    it('auth: error que dice que la clave de Finnhub no es válida', async () => {
      const source = new FakeCalendarSource();
      source.handler = () => new FundamentalsError('auth', 'x', { status: 401 });
      const { store, runner } = setup({ source });

      await runner.run(FIRST);

      expect(store.sync).toMatchObject({ status: 'error', message: MSG_AUTH });
      expect(source.calls).toHaveLength(1);
    });

    it('un error cualquiera (no de Finnhub) es reintentable y, agotado, genérico', async () => {
      const source = new FakeCalendarSource([event('AAPL', '2026-12-09')]);
      const { store, runner } = setup({ source });
      store.failReplaceWith = new Error('deadlock detected');

      await expect(runner.run(FIRST)).rejects.toThrow('deadlock');
      await runner.run(LAST);

      expect(store.sync).toMatchObject({ status: 'error', message: MSG_GENERIC });
    });

    it('si falla al cerrar la pasada (BD), se trata como un fallo reintentable', async () => {
      const { store, runner } = setup();
      store.failFinishWith = new Error('connection terminated');

      await expect(runner.run(FIRST)).rejects.toThrow('connection terminated');
      await runner.run(LAST);

      expect(store.sync?.status).toBe('error');
    });

    it('nunca deja ni en el mensaje del usuario ni en el log la clave, la URL ni el texto original', async () => {
      const raw =
        'GET https://finnhub.io/api/v1/calendar/earnings?from=2026-11-18&token=SECRET_TOKEN_123 falló: 403';
      const source = new FakeCalendarSource();
      source.handler = () => new FundamentalsError('plan', raw, { status: 403 });
      const { store, logger, runner } = setup({ source });

      await runner.run(FIRST);

      const visible = `${store.sync?.message}\n${logger.text()}`;
      expect(visible).not.toContain('SECRET_TOKEN_123');
      expect(visible).not.toContain('https://');
      expect(store.sync?.message).not.toContain('403');
    });
  });

  describe('sin clave de Finnhub', () => {
    it('ninguna petición: unavailable con el mensaje de la clave', async () => {
      const { store, runner } = setup({ source: null });

      const outcome = await runner.run(FIRST);

      expect(outcome.status).toBe('unavailable');
      expect(store.sync).toMatchObject({ status: 'unavailable', message: MSG_NO_KEY });
    });

    it('repetir la pasada no reescribe lo que ya está así', async () => {
      const { store, runner } = setup({ source: null });
      await runner.run(FIRST);
      const writes = store.statusLog.length;

      await runner.run(FIRST);

      expect(store.statusLog).toHaveLength(writes);
    });
  });

  describe('registro', () => {
    it('UNA línea por pasada: presentaciones, fechas y peticiones', async () => {
      const source = new FakeCalendarSource(eventsOnDay('2026-12-09', 4));
      const { logger, runner } = setup({ source });

      await runner.run(FIRST);

      expect(logger.text('log').split('\n')).toEqual([
        'Calendario de resultados: 4 presentaciones del 18 nov al 10 mar (9 peticiones)',
      ]);
    });

    it('con miles de filas, separador de miles; y cuenta los trozos partidos y las filas borradas', async () => {
      const source = new FakeCalendarSource([
        ...eventsOnDay('2026-12-03', 800, 'A'),
        ...eventsOnDay('2026-12-10', 800, 'B'),
      ]);
      const { store, logger, runner } = setup({ source });
      store.put(event('OLD', '2026-08-01'));

      await runner.run(FIRST);

      expect(logger.text('log')).toBe(
        'Calendario de resultados: 1,600 presentaciones del 18 nov al 10 mar ' +
          '(11 peticiones, 1 trozo partido); 1 antiguas borradas',
      );
    });

    it('sin ruido cuando no toca descargar', async () => {
      const { store, logger, runner } = setup();
      store.setSync({ status: 'ready', fetchedAt: minutesAgo(10) });

      await runner.run(FIRST);

      expect(logger.messages).toHaveLength(0);
    });

    it('no escribe ninguna línea de resumen si la pasada falla', async () => {
      const source = new FakeCalendarSource();
      source.handler = () => new FundamentalsError('plan', 'x');
      const { logger, runner } = setup({ source });

      await runner.run(FIRST);

      expect(logger.text('log')).toBe('');
    });
  });
});
