import { FundamentalsError, parseSubmissions } from '@invertir/fundamentals';
import { describe, expect, it } from 'vitest';

import {
  FakeFundamentalsQueue,
  FakeFundamentalsStore,
  createFinnhubStub,
  createSecStub,
  fixture,
} from '../../test/helpers/fundamentals';
import { recordingLogger } from '../../test/helpers/fakes';
import { FundamentalsDailyCheck } from './daily-check';
import type { SecSource } from './sources';

const NOW = new Date('2026-12-08T08:00:00Z');
const DAY = 86_400_000;

/** Día del último informe periódico de AAPL en la fixture de `submissions`. */
const AAPL_FILING = parseSubmissions(fixture('sec', 'submissions_AAPL'))?.latestFiling
  ?.filingDate as string;
const dayDate = (iso: string, offsetDays = 0) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + offsetDays * DAY);

function setup(options: { sec?: SecSource | null; finnhub?: boolean } = {}) {
  const store = new FakeFundamentalsStore();
  const queue = new FakeFundamentalsQueue();
  const logger = recordingLogger();
  const secStub = createSecStub();
  const sec = options.sec === undefined ? secStub.client : options.sec;
  const check = new FundamentalsDailyCheck({
    store,
    sec,
    finnhub: options.finnhub === false ? null : createFinnhubStub().client,
    queue,
    logger,
    now: () => NOW,
  });
  return { store, queue, logger, check, secStub };
}

/** Acción seguida con datos cargados de un informe presentado el día `filed`. */
function loaded(
  store: FakeFundamentalsStore,
  symbol: string,
  filed: string,
  options: { favorite?: boolean } = {},
) {
  store.addInstrument(symbol, {
    isTracked: !options.favorite,
    favorite: options.favorite ?? false,
  });
  store.setStatus(symbol, {
    status: 'ready',
    lastFiledAt: dayDate(filed),
    secFetchedAt: new Date(NOW.getTime() - DAY),
  });
}

describe('FundamentalsDailyCheck', () => {
  it('la fixture de AAPL trae un informe periódico reciente', () => {
    expect(AAPL_FILING).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('sin un informe nuevo solo refresca la parte de Finnhub', async () => {
    const { store, queue, check } = setup();
    loaded(store, 'AAPL', AAPL_FILING);

    const summary = await check.run();

    expect(summary).toMatchObject({ checked: 1, reloads: 0, refreshes: 1, failures: 0 });
    expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'finnhub' }]);
  });

  it('con un informe nuevo (10-K o 10-Q con filed posterior a last_filed_at) recarga todo', async () => {
    const { store, queue, check } = setup();
    loaded(store, 'AAPL', AAPL_FILING);
    store.setStatus('AAPL', { lastFiledAt: dayDate(AAPL_FILING, -1) });

    const summary = await check.run();

    expect(summary).toMatchObject({ checked: 1, reloads: 1, refreshes: 0 });
    expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'daily' }]);
  });

  it('una acción seguida que nunca se cargó (last_filed_at nulo) se carga', async () => {
    const { store, queue, check } = setup();
    store.addInstrument('AAPL', { isTracked: true });

    await check.run();

    expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'daily' }]);
  });

  it('revisa también las favoritas aunque no estén seguidas, y no las acciones ajenas ni los ETF', async () => {
    const { store, queue, check } = setup();
    loaded(store, 'AAPL', AAPL_FILING, { favorite: true });
    store.addInstrument('JPM'); // ni seguida ni favorita
    store.addInstrument('SPY', { type: 'etf', isTracked: true }); // no es una acción

    const summary = await check.run();

    expect(summary.checked).toBe(1);
    expect(queue.symbols).toEqual(['AAPL']);
  });

  it('sin FINNHUB_API_KEY no refresca Finnhub, pero sí recarga si hay informe nuevo', async () => {
    const noReport = setup({ finnhub: false });
    loaded(noReport.store, 'AAPL', AAPL_FILING);
    await noReport.check.run();
    expect(noReport.queue.jobs).toEqual([]);

    const report = setup({ finnhub: false });
    loaded(report.store, 'AAPL', AAPL_FILING);
    report.store.setStatus('AAPL', { lastFiledAt: dayDate(AAPL_FILING, -30) });
    await report.check.run();
    expect(report.queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'daily' }]);
  });

  it('un informe sin hechos (por ejemplo, un 10-K/A) no hace recargar la acción cada día', async () => {
    const { store, queue, check } = setup();
    loaded(store, 'AAPL', AAPL_FILING);
    store.setStatus('AAPL', { lastFiledAt: dayDate(AAPL_FILING, -3) });

    await check.run();
    queue.complete('AAPL'); // la recarga terminó, pero last_filed_at no avanzó
    const second = await check.run();

    expect(second.reloads).toBe(0);
    expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'finnhub' }]);
  });

  it('las acciones sin datos (unavailable o error) no se reintentan a diario, sí pasados 7 días', async () => {
    const { store, queue, check } = setup();
    store.addInstrument('AAPL', { isTracked: true });
    store.addInstrument('JPM', { isTracked: true });
    store.setStatus('AAPL', {
      status: 'unavailable',
      secFetchedAt: new Date(NOW.getTime() - 2 * DAY),
    });
    store.setStatus('JPM', { status: 'error', secFetchedAt: new Date(NOW.getTime() - 8 * DAY) });

    const summary = await check.run();

    expect(summary.checked).toBe(1);
    expect(queue.symbols).toEqual(['JPM']);
  });

  it('una acción que la SEC no conoce no genera ningún trabajo', async () => {
    const { store, queue, check, secStub } = setup();
    store.addInstrument('ZZZZ', { isTracked: true });

    const summary = await check.run();

    expect(summary).toMatchObject({ checked: 1, reloads: 0, refreshes: 0, failures: 0 });
    expect(queue.jobs).toEqual([]);
    expect(secStub.calls.some((call) => call.includes('submissions'))).toBe(false);
  });

  it('el fallo de una acción no impide revisar las demás', async () => {
    const { store, queue, logger, secStub } = setup();
    loaded(store, 'AAPL', AAPL_FILING);
    loaded(store, 'JPM', AAPL_FILING);
    const failing: SecSource = {
      getTickerMap: () => secStub.client.getTickerMap(),
      getCompanyData: (symbol) => secStub.client.getCompanyData(symbol),
      getSubmissions: async (cik) => {
        if (String(cik) === '0000019617') throw new FundamentalsError('network', 'sin red');
        return secStub.client.getSubmissions(cik);
      },
    };
    const check = new FundamentalsDailyCheck({
      store,
      sec: failing,
      finnhub: createFinnhubStub().client,
      queue,
      logger,
      now: () => NOW,
    });

    const summary = await check.run();

    expect(summary).toMatchObject({ checked: 2, failures: 1, refreshes: 1 });
    expect(queue.symbols).toEqual(['AAPL']);
    expect(logger.text('warn')).toContain('JPM: no se pudo comprobar');
  });

  it('no cuenta los jobs que ya estaban en la cola (por ejemplo, una solicitud de la API en curso)', async () => {
    const { store, queue, check } = setup();
    loaded(store, 'AAPL', AAPL_FILING);
    await queue.enqueueLoad({ symbol: 'AAPL', trigger: 'request' });

    const summary = await check.run();

    expect(summary.refreshes).toBe(0);
    expect(queue.jobs).toEqual([{ symbol: 'AAPL', trigger: 'request' }]);
  });

  it('sin SEC_USER_AGENT no hace nada', async () => {
    const { store, queue, check } = setup({ sec: null });
    loaded(store, 'AAPL', AAPL_FILING);

    const summary = await check.run();

    expect(summary).toMatchObject({ checked: 0, detail: 'falta SEC_USER_AGENT' });
    expect(queue.jobs).toEqual([]);
  });
});
