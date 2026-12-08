import { normalizeFacts, type NormalizedStatementRow } from '@invertir/fundamentals';
import { describe, expect, it } from 'vitest';

import {
  FakeFundamentalsStore,
  TEST_API_KEY,
  TEST_USER_AGENT,
  createFinnhubStub,
  createSecStub,
  fixture,
  type FinnhubStubOptions,
  type SecStubOptions,
} from '../../test/helpers/fundamentals';
import { recordingLogger } from '../../test/helpers/fakes';
import { FakeFundamentalsQueue } from '../../test/helpers/fundamentals';
import type { ChannelSubscription } from '../redis/channel-subscription';
import { FundamentalsLoader, type AttemptInfo } from './fundamentals-loader';
import { FundamentalsRequestWatcher } from './request-watcher';
import {
  MSG_AUTH,
  MSG_GENERIC,
  MSG_NOT_CONFIGURED,
  MSG_NOT_IN_SEC,
  MSG_NOT_STOCK,
} from './messages';

const NOW = new Date('2026-12-07T12:00:00Z');
const MINUTE = 60_000;
const FIRST: AttemptInfo = { attempt: 1, attempts: 3 };
const LAST: AttemptInfo = { attempt: 3, attempts: 3 };

interface SetupOptions {
  sec?: SecStubOptions | null;
  finnhub?: FinnhubStubOptions | null;
  normalize?: typeof normalizeFacts;
}

/** Cargador con clientes REALES de la SEC y Finnhub alimentados por las fixtures (sin red). */
function setup(options: SetupOptions = {}) {
  const store = new FakeFundamentalsStore();
  const logger = recordingLogger();
  const secStub = createSecStub(options.sec ?? {});
  const finnhubStub = createFinnhubStub(options.finnhub ?? {});
  const loader = new FundamentalsLoader({
    store,
    sec: options.sec === null ? null : secStub.client,
    finnhub: options.finnhub === null ? null : finnhubStub.client,
    logger,
    now: () => NOW,
    ...(options.normalize ? { normalize: options.normalize } : {}),
  });
  return { store, logger, loader, secStub, finnhubStub };
}

/** Acción con una solicitud pendiente de la API (sin datos todavía). */
function requested(store: FakeFundamentalsStore, symbol: string, type: 'stock' | 'etf' = 'stock') {
  store.addInstrument(symbol, { type });
  store.setStatus(symbol, { status: 'pending', requestedAt: new Date(NOW.getTime() - MINUTE) });
}

const request = (symbol: string) => ({ symbol, trigger: 'request' as const });

describe('FundamentalsLoader: AAPL completo', () => {
  it('guarda estados, perfil, resultados y recomendaciones y deja la acción en ready', async () => {
    const { store, loader, secStub, finnhubStub } = setup();
    requested(store, 'AAPL');

    const outcome = await loader.load(request('AAPL'), FIRST);

    const id = store.idOf('AAPL');
    expect(outcome).toMatchObject({ symbol: 'AAPL', status: 'ready', annual: 8, quarters: 24 });
    expect(store.annual.get(id)).toHaveLength(8);
    expect(store.quarter.get(id)).toHaveLength(24);
    // Del más reciente al más antiguo
    const quarters = store.quarter.get(id) as NormalizedStatementRow[];
    expect((quarters[0]?.periodEnd ?? '') > (quarters[23]?.periodEnd ?? '')).toBe(true);

    const status = store.statusOf('AAPL');
    expect(status).toMatchObject({ status: 'ready', message: null, secFetchedAt: NOW });
    expect(status?.lastFiledAt?.toISOString()).toBe('2026-11-03T00:00:00.000Z');
    expect(status?.finnhubFetchedAt).toEqual(NOW);
    // `requested_at` es de la API: el worker no lo toca.
    expect(status?.requestedAt).toEqual(new Date(NOW.getTime() - MINUTE));

    const profile = store.profiles.get(id);
    expect(profile).toMatchObject({
      cik: '0000320193',
      legalName: 'Apple Inc.',
      sicCode: '3571',
      sicDescription: 'Electronic Computers',
      fiscalYearEnd: '0925',
      stateOfIncorporation: 'CA',
      industry: 'Technology',
      ipoDate: '1980-12-12',
    });
    expect(profile?.beta).toBeTypeOf('number');
    // Finnhub da la capitalización y las acciones en millones: en el perfil, en unidades.
    expect(profile?.marketCap).toBeCloseTo(5026245.75248958 * 1e6, -3);
    expect(profile?.sharesOutstanding).toBeCloseTo(14594.18 * 1e6, -3);

    const finnhubEarnings = fixture<unknown[]>('finnhub', 'earnings_AAPL');
    const recs = fixture<unknown[]>('finnhub', 'recommendation_AAPL');
    expect(store.earnings.get(id)?.size).toBe(finnhubEarnings.length);
    expect(store.recommendations.get(id)?.size).toBe(recs.length);
    // 3 solicitudes a la SEC (tickers, hechos y ficha) y 5 a Finnhub
    expect(secStub.calls).toHaveLength(3);
    expect(finnhubStub.calls).toHaveLength(5);
  });

  it('alinea los resultados de Finnhub con los trimestres fiscales de la SEC', async () => {
    const { store, loader } = setup();
    requested(store, 'AAPL');

    await loader.load(request('AAPL'), FIRST);

    const rows = [...(store.earnings.get(store.idOf('AAPL'))?.values() ?? [])];
    // Finnhub fecha el T4 con 2026-09-30; el cierre fiscal de Apple fue el 26 de septiembre.
    const q4 = rows.find((row) => row.fiscalYear === 2026 && row.fiscalQuarter === 4);
    expect(q4?.periodEnd).toBe('2026-09-26');
    expect(q4?.revenueActual).toBeGreaterThan(1e10);
  });

  it('pasa por loading y termina en ready; a la SEC le manda el User-Agent', async () => {
    const { store, loader, secStub } = setup();
    requested(store, 'AAPL');

    await loader.load(request('AAPL'), FIRST);

    expect(store.statusLog.map((entry) => entry.status)).toEqual(['loading', 'ready']);
    expect([...secStub.userAgents]).toEqual([TEST_USER_AGENT]);
  });

  it('es idempotente: cargar dos veces deja los mismos datos', async () => {
    const { store, loader } = setup();
    requested(store, 'AAPL');

    await loader.load(request('AAPL'), FIRST);
    store.setStatus('AAPL', { requestedAt: new Date(NOW.getTime() + MINUTE) });
    const second = await loader.load(request('AAPL'), FIRST);

    const id = store.idOf('AAPL');
    expect(second).toMatchObject({ status: 'ready', annual: 8, quarters: 24 });
    expect(store.annual.get(id)).toHaveLength(8);
    expect(store.quarter.get(id)).toHaveLength(24);
    expect(store.earnings.get(id)?.size).toBe(4);
  });

  it('resume la carga en el log: símbolo, años, trimestres, partidas de Finnhub y duración', async () => {
    const { store, loader, logger } = setup();
    requested(store, 'AAPL');

    await loader.load(request('AAPL'), FIRST);

    expect(logger.text('log')).toMatch(
      /^AAPL cargado: 8 años, 24 trimestres, \d+ partidas de Finnhub, \d+\.\d{2} s$/,
    );
  });

  it('guarda la próxima fecha de resultados cuando Finnhub la tiene y borra la anterior si ya no hay', async () => {
    const calendar = {
      earningsCalendar: [
        {
          date: '2027-01-29',
          epsActual: null,
          epsEstimate: 2.65,
          hour: 'amc',
          quarter: 1,
          revenueActual: null,
          revenueEstimate: 140_000_000_000,
          symbol: 'AAPL',
          year: 2027,
        },
      ],
    };
    const withNext = setup({ finnhub: { calendar } });
    requested(withNext.store, 'AAPL');
    await withNext.loader.load(request('AAPL'), FIRST);
    const id = withNext.store.idOf('AAPL');
    const next = withNext.store.earnings.get(id)?.get('2027-Q1');
    expect(next).toMatchObject({ reportDate: '2027-01-29', epsActual: null, epsEstimate: 2.65 });

    // Otro día Finnhub ya no da esa fecha: la fila "próxima" desaparece.
    const without = setup();
    without.store.earnings.set(
      without.store.addInstrument('AAPL').id,
      new Map([['2027-Q1', next!]]),
    );
    without.store.setStatus('AAPL', { status: 'ready', secFetchedAt: NOW, requestedAt: null });
    await without.loader.load({ symbol: 'AAPL', trigger: 'daily' }, FIRST);
    expect(without.store.earnings.get(without.store.idOf('AAPL'))?.has('2027-Q1')).toBe(false);
  });
});

describe('FundamentalsLoader: sin datos de la SEC', () => {
  it('TSM (IFRS): unavailable con el motivo de la normalización', async () => {
    const { store, loader, logger } = setup();
    requested(store, 'TSM');

    const outcome = await loader.load(request('TSM'), FIRST);

    expect(outcome.status).toBe('unavailable');
    const status = store.statusOf('TSM');
    expect(status?.status).toBe('unavailable');
    expect(status?.message).toBe(normalizeFacts(fixture('sec', 'facts_TSM')).unavailable?.reason);
    expect(status?.message).toContain('IFRS');
    expect(status?.secFetchedAt).toEqual(NOW);
    expect(store.annual.size).toBe(0);
    expect(logger.text('log')).toContain('TSM: unavailable');
  });

  it('ticker desconocido para la SEC: unavailable con el mensaje correspondiente', async () => {
    const { store, loader } = setup();
    requested(store, 'ZZZZ');

    const outcome = await loader.load(request('ZZZZ'), FIRST);

    expect(outcome.status).toBe('unavailable');
    expect(store.statusOf('ZZZZ')).toMatchObject({
      status: 'unavailable',
      message: MSG_NOT_IN_SEC,
      secFetchedAt: NOW,
    });
    expect(MSG_NOT_IN_SEC).toBe('La SEC no tiene informes de esta empresa');
  });

  it('sin SEC_USER_AGENT: unavailable sin salir a la red', async () => {
    const { store, loader, secStub, finnhubStub } = setup({ sec: null });
    requested(store, 'AAPL');

    const outcome = await loader.load(request('AAPL'), FIRST);

    expect(outcome.status).toBe('unavailable');
    expect(store.statusOf('AAPL')).toMatchObject({
      status: 'unavailable',
      message: 'Los datos fundamentales no están configurados (falta SEC_USER_AGENT)',
      secFetchedAt: NOW,
    });
    expect(MSG_NOT_CONFIGURED).toContain('SEC_USER_AGENT');
    expect(secStub.calls).toEqual([]);
    expect(finnhubStub.calls).toEqual([]);
  });

  it('un instrumento que no es una acción: unavailable', async () => {
    const { store, loader, secStub } = setup();
    requested(store, 'SPY', 'etf');

    const outcome = await loader.load(request('SPY'), FIRST);

    expect(outcome.status).toBe('unavailable');
    expect(store.statusOf('SPY')?.message).toBe(MSG_NOT_STOCK);
    expect(secStub.calls).toEqual([]);
  });

  it('un instrumento desconocido o inactivo se ignora sin tocar la BD', async () => {
    const { store, loader } = setup();
    store.addInstrument('OLD', { isActive: false });

    const unknown = await loader.load(request('NOPE'), FIRST);
    const inactive = await loader.load(request('OLD'), FIRST);

    expect(unknown.status).toBe('skipped');
    expect(inactive.status).toBe('skipped');
    expect(store.statuses.size).toBe(0);
  });
});

describe('FundamentalsLoader: Finnhub opcional y tolerante', () => {
  it('sin FINNHUB_API_KEY omite Finnhub sin error y la acción queda ready', async () => {
    const { store, loader, finnhubStub } = setup({ finnhub: null });
    requested(store, 'AAPL');

    const outcome = await loader.load(request('AAPL'), FIRST);

    const id = store.idOf('AAPL');
    expect(outcome).toMatchObject({ status: 'ready', finnhubItems: 0 });
    expect(store.statusOf('AAPL')).toMatchObject({ status: 'ready', finnhubFetchedAt: null });
    expect(store.profiles.get(id)?.industry).toBeUndefined();
    expect(store.earnings.size).toBe(0);
    expect(finnhubStub.calls).toEqual([]);
  });

  it('si Finnhub falla por completo, los fundamentales de la SEC quedan ready', async () => {
    const { store, loader, logger } = setup({
      finnhub: {
        failPaths: [
          '/stock/profile2',
          '/stock/metric',
          '/stock/earnings',
          '/calendar/earnings',
          '/stock/recommendation',
        ],
      },
    });
    requested(store, 'AAPL');

    const outcome = await loader.load(request('AAPL'), FIRST);

    expect(outcome).toMatchObject({ status: 'ready', annual: 8, quarters: 24, finnhubItems: 0 });
    expect(store.statusOf('AAPL')).toMatchObject({ status: 'ready', finnhubFetchedAt: null });
    expect(store.annual.get(store.idOf('AAPL'))).toHaveLength(8);
    expect(
      logger.messages.filter((m) => m.level === 'warn' && m.message.includes('Finnhub')),
    ).toHaveLength(5);
  });

  it('si solo falla una parte de Finnhub, se guarda el resto y se anota la hora', async () => {
    const { store, loader } = setup({ finnhub: { failPaths: ['/stock/earnings'] } });
    requested(store, 'AAPL');

    const outcome = await loader.load(request('AAPL'), FIRST);

    const id = store.idOf('AAPL');
    expect(outcome.status).toBe('ready');
    expect(store.profiles.get(id)?.industry).toBe('Technology');
    expect(store.earnings.get(id)?.size ?? 0).toBe(0);
    expect(store.recommendations.get(id)?.size).toBeGreaterThan(0);
    expect(store.statusOf('AAPL')?.finnhubFetchedAt).toEqual(NOW);
  });

  it('un fallo al guardar lo de Finnhub tampoco tumba los datos de la SEC', async () => {
    const { store, loader, logger } = setup();
    requested(store, 'AAPL');
    store.saveFinnhub = async () => {
      throw new Error('conexión perdida');
    };

    const outcome = await loader.load(request('AAPL'), FIRST);

    expect(outcome.status).toBe('ready');
    expect(store.statusOf('AAPL')?.status).toBe('ready');
    expect(logger.text('warn')).toContain('no se pudo guardar lo de Finnhub');
  });

  it('el refresco solo de Finnhub no llama a la SEC y usa los trimestres guardados', async () => {
    const { store, loader, secStub, finnhubStub } = setup();
    requested(store, 'AAPL');
    await loader.load(request('AAPL'), FIRST);
    secStub.calls.length = 0;
    finnhubStub.calls.length = 0;
    store.statusLog.length = 0;

    const outcome = await loader.load({ symbol: 'AAPL', trigger: 'finnhub' }, FIRST);

    expect(outcome).toMatchObject({
      status: 'ready',
      annual: 0,
      quarters: 0,
      detail: 'solo Finnhub',
    });
    expect(secStub.calls).toEqual([]);
    expect(finnhubStub.calls).toHaveLength(5);
    expect(store.statusLog).toEqual([]);
    // Los resultados siguen alineados con los trimestres leídos de la BD.
    const q4 = store.earnings.get(store.idOf('AAPL'))?.get('2026-Q4');
    expect(q4?.periodEnd).toBe('2026-09-26');
  });

  it('el refresco de Finnhub se omite sin clave o si la acción no tiene datos', async () => {
    const noKey = setup({ finnhub: null });
    noKey.store.addInstrument('AAPL');
    noKey.store.setStatus('AAPL', { status: 'ready' });
    expect((await noKey.loader.load({ symbol: 'AAPL', trigger: 'finnhub' }, FIRST)).status).toBe(
      'skipped',
    );

    const noData = setup();
    noData.store.addInstrument('AAPL');
    noData.store.setStatus('AAPL', { status: 'error' });
    expect((await noData.loader.load({ symbol: 'AAPL', trigger: 'finnhub' }, FIRST)).status).toBe(
      'skipped',
    );
    expect(noData.finnhubStub.calls).toEqual([]);
  });
});

describe('FundamentalsLoader: estado durante la carga', () => {
  it('un refresco de una acción ready conserva ready (la API sigue sirviendo lo anterior)', async () => {
    const { store, loader } = setup();
    requested(store, 'AAPL');
    await loader.load(request('AAPL'), FIRST);
    store.statusLog.length = 0;
    store.setStatus('AAPL', { requestedAt: new Date(NOW.getTime() + MINUTE) }); // "stale": nueva solicitud

    const outcome = await loader.load(request('AAPL'), FIRST);

    expect(outcome.status).toBe('ready');
    // Nunca pasó por loading
    expect(store.statusLog.map((entry) => entry.status)).toEqual(['ready']);
  });

  it.each(['pending', 'error', 'unavailable'] as const)(
    'si el estado era %s (sin datos), pone loading al empezar',
    async (initial) => {
      const { store, loader } = setup();
      store.addInstrument('AAPL');
      store.setStatus('AAPL', { status: initial, requestedAt: new Date(NOW.getTime() - MINUTE) });

      await loader.load(request('AAPL'), FIRST);

      expect(store.statusLog.map((entry) => entry.status)).toEqual(['loading', 'ready']);
    },
  );

  it('una solicitud que ya se atendió (o repetida) no recarga nada', async () => {
    const { store, loader, secStub } = setup();
    requested(store, 'AAPL');
    await loader.load(request('AAPL'), FIRST);
    secStub.calls.length = 0;

    const again = await loader.load(request('AAPL'), FIRST);

    expect(again).toMatchObject({ status: 'skipped', detail: 'no hay una solicitud pendiente' });
    expect(secStub.calls).toEqual([]);
  });

  it('las cargas de la comprobación diaria y de recuperación no necesitan una solicitud', async () => {
    const { store, loader } = setup();
    store.addInstrument('AAPL');
    store.setStatus('AAPL', { status: 'loading' }); // atascado

    const recovery = await loader.load({ symbol: 'AAPL', trigger: 'recovery' }, FIRST);
    const daily = await loader.load({ symbol: 'AAPL', trigger: 'daily' }, FIRST);

    expect(recovery.status).toBe('ready');
    expect(daily.status).toBe('ready');
  });
});

describe('FundamentalsLoader: recorte a 12 ejercicios y 24 trimestres', () => {
  /** Normalizador que devuelve muchos más periodos de los que se guardan. */
  const manyPeriods: typeof normalizeFacts = (input) => {
    const real = normalizeFacts(input);
    const clone = (rows: NormalizedStatementRow[], count: number, step: number) =>
      Array.from({ length: count }, (_, i) => {
        const base = rows[i % rows.length] as NormalizedStatementRow;
        const year = 2026 - Math.floor((i * step) / 12);
        const month = String(12 - ((i * step) % 12)).padStart(2, '0');
        return { ...base, fiscalYear: year, periodEnd: `${year}-${month}-28` };
      });
    return { ...real, annual: clone(real.annual, 15, 12), quarter: clone(real.quarter, 30, 3) };
  };

  it('guarda solo los 12 ejercicios y los 24 trimestres más recientes', async () => {
    const { store, loader } = setup({ normalize: manyPeriods });
    requested(store, 'AAPL');

    const outcome = await loader.load(request('AAPL'), FIRST);

    const id = store.idOf('AAPL');
    expect(outcome).toMatchObject({ annual: 12, quarters: 24 });
    expect(store.annual.get(id)).toHaveLength(12);
    expect(store.quarter.get(id)).toHaveLength(24);
    const synthetic = manyPeriods(fixture('sec', 'facts_AAPL') as never);
    expect(store.annual.get(id)).toEqual(synthetic.annual.slice(0, 12));
    expect(store.quarter.get(id)).toEqual(synthetic.quarter.slice(0, 24));
  });

  it('una carga posterior reemplaza lo anterior: no quedan periodos que ya no corresponden', async () => {
    const { store, loader } = setup({ normalize: manyPeriods });
    requested(store, 'AAPL');
    await loader.load(request('AAPL'), FIRST);
    const id = store.idOf('AAPL');
    expect(store.annual.get(id)).toHaveLength(12);

    const fewer = setup();
    fewer.store.annual.set(fewer.store.addInstrument('AAPL').id, store.annual.get(id) as never);
    fewer.store.setStatus('AAPL', {
      status: 'ready',
      requestedAt: new Date(NOW.getTime() - MINUTE),
      secFetchedAt: new Date(NOW.getTime() - 2 * MINUTE),
    });
    await fewer.loader.load(request('AAPL'), FIRST);

    expect(fewer.store.annual.get(fewer.store.idOf('AAPL'))).toHaveLength(8);
  });
});

describe('FundamentalsLoader: errores y reintentos', () => {
  it('un fallo transitorio con intentos pendientes se relanza (BullMQ reintenta) y no marca error', async () => {
    const { store, loader } = setup({ sec: { failWith: 503 } });
    requested(store, 'AAPL');

    await expect(loader.load(request('AAPL'), FIRST)).rejects.toThrow();

    // Sigue en loading: la API no ve un error mientras hay reintentos.
    expect(store.statusOf('AAPL')?.status).toBe('loading');
    expect(store.statusOf('AAPL')?.secFetchedAt).toBeNull();
  });

  it('agotados los reintentos, la acción queda en error con un mensaje para el usuario y sec_fetched_at', async () => {
    const { store, loader, logger } = setup({ sec: { failWith: 503 } });
    requested(store, 'AAPL');

    const outcome = await loader.load(request('AAPL'), LAST);

    expect(outcome.status).toBe('error');
    expect(store.statusOf('AAPL')).toMatchObject({
      status: 'error',
      message: MSG_GENERIC,
      secFetchedAt: NOW,
    });
    expect(logger.text('error')).toContain('AAPL: la carga falló');
  });

  it('un 429 sin reintentos pendientes deja un mensaje de límite de peticiones', async () => {
    const { store, loader } = setup({ sec: { failWith: 429 } });
    requested(store, 'AAPL');

    await loader.load(request('AAPL'), LAST);

    expect(store.statusOf('AAPL')?.message).toContain('limitó las peticiones');
  });

  it('un rechazo de la SEC (403) no se reintenta: error inmediato', async () => {
    const { store, loader } = setup({ sec: { failWith: 403 } });
    requested(store, 'AAPL');

    const outcome = await loader.load(request('AAPL'), FIRST);

    expect(outcome.status).toBe('error');
    expect(store.statusOf('AAPL')?.message).toBe(MSG_AUTH);
  });

  it('un fallo de la BD al guardar se reintenta y, al final, queda en error', async () => {
    const { store, loader } = setup();
    requested(store, 'AAPL');
    store.saveSec = async () => {
      throw new Error('conexión perdida');
    };

    await expect(loader.load(request('AAPL'), FIRST)).rejects.toThrow('conexión perdida');
    const outcome = await loader.load(request('AAPL'), LAST);

    expect(outcome.status).toBe('error');
    expect(store.statusOf('AAPL')?.message).toBe(MSG_GENERIC);
  });
});

describe('FundamentalsLoader: secretos', () => {
  const secrets = [TEST_USER_AGENT, 'persona.prueba@ejemplo.invalid', TEST_API_KEY];

  it('ni el correo del User-Agent ni la clave de Finnhub salen en los logs ni en los mensajes', async () => {
    const ok = setup();
    requested(ok.store, 'AAPL');
    await ok.loader.load(request('AAPL'), FIRST);

    const failing = setup({
      sec: { failWith: 500 },
      finnhub: { failPaths: ['/stock/earnings', '/stock/profile2'] },
    });
    requested(failing.store, 'AAPL');
    await failing.loader.load(request('AAPL'), LAST);
    const finnhubFail = setup({ finnhub: { failPaths: ['/stock/profile2', '/stock/metric'] } });
    requested(finnhubFail.store, 'AAPL');
    await finnhubFail.loader.load(request('AAPL'), FIRST);

    for (const run of [ok, failing, finnhubFail]) {
      const everything =
        JSON.stringify(run.logger.messages) + JSON.stringify([...run.store.statuses.values()]);
      for (const secret of secrets) expect(everything).not.toContain(secret);
    }
    // Y la clave de Finnhub va en la cabecera, no en la URL
    expect([...ok.finnhubStub.tokens]).toEqual([TEST_API_KEY]);
  });
});

describe('FundamentalsLoader: un refresco que falla no borra datos buenos', () => {
  const HOUR = 3_600_000;
  const LOADED_AT = new Date(NOW.getTime() - 9 * 24 * HOUR); // datos de hace 9 días: caducados

  /** AAPL cargada con éxito hace 9 días y una nueva solicitud pendiente (la API los vio caducados). */
  async function loadedThenRequested(options: SetupOptions) {
    const first = setup();
    requested(first.store, 'AAPL');
    await first.loader.load(request('AAPL'), FIRST);
    const id = first.store.idOf('AAPL');
    const refresh = setup(options);
    refresh.store.addInstrument('AAPL');
    refresh.store.annual.set(refresh.store.idOf('AAPL'), first.store.annual.get(id) as never);
    refresh.store.quarter.set(refresh.store.idOf('AAPL'), first.store.quarter.get(id) as never);
    refresh.store.profiles.set(refresh.store.idOf('AAPL'), first.store.profiles.get(id) as never);
    refresh.store.setStatus('AAPL', {
      status: 'ready',
      secFetchedAt: LOADED_AT,
      lastFiledAt: new Date('2026-11-03T00:00:00Z'),
      requestedAt: new Date(NOW.getTime() - MINUTE),
    });
    return refresh;
  }

  /** Lo que debe quedar intacto tras un refresco fallido. */
  function expectKept(run: Awaited<ReturnType<typeof loadedThenRequested>>) {
    const status = run.store.statusOf('AAPL');
    const id = run.store.idOf('AAPL');
    expect(status).toMatchObject({ status: 'ready', message: null, secFetchedAt: LOADED_AT });
    expect(status?.lastFiledAt?.toISOString()).toBe('2026-11-03T00:00:00.000Z');
    // Ya no cuenta como solicitud pendiente
    expect(status?.requestedAt).toBeNull();
    expect(run.store.annual.get(id)).toHaveLength(8);
    expect(run.store.quarter.get(id)).toHaveLength(24);
    expect(run.store.profiles.get(id)?.cik).toBe('0000320193');
    expect(run.store.saveSecCalls).toEqual([]);
    expect(run.store.statusLog.map((entry) => entry.status)).not.toContain('error');
    expect(run.store.statusLog.map((entry) => entry.status)).not.toContain('loading');
  }

  it('reintentos agotados: conserva ready, los datos y sec_fetched_at, y limpia la solicitud', async () => {
    const run = await loadedThenRequested({ sec: { failWith: 503 } });

    const outcome = await run.loader.load(request('AAPL'), LAST);

    expect(outcome).toMatchObject({ status: 'ready', kept: true });
    expectKept(run);
    expect(run.logger.text('error')).toContain('AAPL: la carga falló');
    expect(run.logger.text('warn')).toContain('se conservan los datos anteriores');
  });

  it('error no reintentable de la SEC (403): también conserva ready', async () => {
    const run = await loadedThenRequested({ sec: { failWith: 403 } });

    const outcome = await run.loader.load(request('AAPL'), FIRST);

    expect(outcome).toMatchObject({ status: 'ready', kept: true });
    expectKept(run);
  });

  it('con intentos pendientes no toca nada: BullMQ reintenta y la solicitud sigue pendiente', async () => {
    const run = await loadedThenRequested({ sec: { failWith: 503 } });

    await expect(run.loader.load(request('AAPL'), FIRST)).rejects.toThrow();

    expect(run.store.statusOf('AAPL')).toMatchObject({ status: 'ready', secFetchedAt: LOADED_AT });
    expect(run.store.statusOf('AAPL')?.requestedAt).not.toBeNull();
  });

  it.each([
    ['la SEC deja de conocer el ticker', 'ZZZZ'],
    ['la empresa pasa a IFRS', 'TSM'],
  ])(
    'un unavailable inesperado en un refresco (%s) no borra los datos buenos',
    async (_name, symbol) => {
      const run = await loadedThenRequested({});
      // La misma acción, pero la SEC contesta como si fuera otra empresa sin estados utilizables.
      const id = run.store.idOf('AAPL');
      run.store.instruments.delete('AAPL');
      run.store.instruments.set(symbol, {
        id,
        symbol,
        type: 'stock',
        isActive: true,
        isTracked: false,
        favorite: false,
      });

      const outcome = await run.loader.load(request(symbol), FIRST);

      expect(outcome).toMatchObject({ status: 'ready', kept: true });
      const status = run.store.statuses.get(id);
      expect(status).toMatchObject({ status: 'ready', message: null, secFetchedAt: LOADED_AT });
      expect(status?.requestedAt).toBeNull();
      expect(run.store.annual.get(id)).toHaveLength(8);
      expect(run.logger.text('warn')).toContain('se conservan los datos anteriores');
    },
  );

  it('sin SEC_USER_AGENT, un refresco tampoco borra los datos buenos', async () => {
    const run = await loadedThenRequested({ sec: null });

    const outcome = await run.loader.load(request('AAPL'), FIRST);

    expect(outcome).toMatchObject({ status: 'ready', kept: true });
    expectKept(run);
  });

  it('error queda solo para las acciones que nunca tuvieron datos', async () => {
    const { store, loader } = setup({ sec: { failWith: 503 } });
    store.addInstrument('AAPL');
    store.setStatus('AAPL', { status: 'error', requestedAt: new Date(NOW.getTime() - MINUTE) });

    const outcome = await loader.load(request('AAPL'), LAST);

    expect(outcome.status).toBe('error');
    expect(store.statusOf('AAPL')).toMatchObject({ status: 'error', secFetchedAt: NOW });
  });

  it('la recogida de cada minuto no vuelve a encolar el refresco fallido', async () => {
    const run = await loadedThenRequested({ sec: { failWith: 503 } });
    await run.loader.load(request('AAPL'), LAST);
    const queue = new FakeFundamentalsQueue();
    const subscription: ChannelSubscription = {
      start: async () => undefined,
      stop: async () => undefined,
    };
    const watcher = new FundamentalsRequestWatcher({
      subscription,
      store: run.store,
      queue,
      logger: run.logger,
      now: () => NOW,
    });

    expect(await run.store.listPending()).toEqual([]);
    expect(await watcher.pickPending()).toEqual([]);
    expect(await watcher.pickPending()).toEqual([]);

    expect(queue.jobs).toEqual([]);
  });
});
