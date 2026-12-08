import { FundamentalsError } from '@invertir/fundamentals';
import { describe, expect, it, vi } from 'vitest';

import { recordingLogger } from '../../test/helpers/fakes';
import {
  article,
  articles,
  FakeNewsSource,
  FakeNewsStore,
  NEWS_NOW,
} from '../../test/helpers/news';
import {
  MSG_AUTH,
  MSG_BAD_REQUEST,
  MSG_GENERIC,
  MSG_NO_COMPANY_NEWS,
  MSG_NO_KEY,
  MSG_NO_PLAN,
} from './messages';
import { describeNewsError, NewsLoader } from './news-loader';

const DAY_MS = 86_400_000;
const MINUTE = 60_000;
const LAST = { attempt: 3, attempts: 3 };
const FIRST = { attempt: 1, attempts: 3 };

function setup(options: { source?: FakeNewsSource | null } = {}) {
  const store = new FakeNewsStore();
  store.now = NEWS_NOW;
  const source = options.source === undefined ? new FakeNewsSource() : options.source;
  const logger = recordingLogger();
  const sleep = vi.fn(async () => undefined);
  const loader = new NewsLoader({ store, source, logger, now: () => NEWS_NOW, sleep });
  return { store, source, logger, sleep, loader };
}

/** La API pide la descarga: escribe `requested_at` (y `pending` si no había datos). */
function requested(store: FakeNewsStore, symbol: string, status: 'pending' | 'ready' = 'pending') {
  store.addInstrument(symbol);
  store.setStatus(symbol, {
    status,
    requestedAt: new Date(NEWS_NOW.getTime() - MINUTE),
    fetchedAt: status === 'ready' ? new Date(NEWS_NOW.getTime() - 3_600_000) : null,
  });
}

const request = (symbol: string) => ({ symbol, trigger: 'request' as const });

describe('NewsLoader', () => {
  it('descarga, guarda y deja ready con el mensaje a nulo y fetched_at = ahora', async () => {
    const { store, source, loader, logger } = setup();
    requested(store, 'AAPL');
    source!.setCompany('AAPL', articles(1, 5));

    const outcome = await loader.load(request('AAPL'), FIRST);

    expect(outcome).toMatchObject({ symbol: 'AAPL', status: 'ready', received: 5, inserted: 5 });
    expect(store.statusOf('AAPL')).toMatchObject({
      status: 'ready',
      message: null,
      fetchedAt: NEWS_NOW,
      requestedAt: null,
    });
    expect(store.articlesOf('AAPL')).toHaveLength(5);
    expect(logger.text('log')).toContain('AAPL: 5 noticias, 5 nuevas');
  });

  it('pasa por loading al empezar', async () => {
    const { store, source, loader } = setup();
    requested(store, 'AAPL');
    source!.setCompany('AAPL', articles(1, 2));

    await loader.load(request('AAPL'), FIRST);

    expect(store.statusLog.map((item) => item.status)).toEqual(['loading', 'ready']);
  });

  it('pide desde hace 30 días hasta mañana', async () => {
    const { store, source, loader } = setup();
    requested(store, 'AAPL');

    await loader.load(request('AAPL'), FIRST);

    const range = source!.companyCalls[0]!.range;
    expect(range.from.getTime()).toBe(NEWS_NOW.getTime() - 30 * DAY_MS);
    expect(range.to.getTime()).toBe(NEWS_NOW.getTime() + DAY_MS);
  });

  it('si ya estaba ready, sigue en ready mientras refresca (la web no parpadea)', async () => {
    const { store, source, loader } = setup();
    requested(store, 'AAPL', 'ready');
    source!.setCompany('AAPL', articles(1, 2));

    await loader.load(request('AAPL'), FIRST);

    expect(store.statusLog.map((item) => item.status)).toEqual(['ready']);
    expect(store.statusOf('AAPL')?.fetchedAt).toEqual(NEWS_NOW);
  });

  it('cero noticias también es ready (y no borra lo que ya había)', async () => {
    const { store, source, loader, sleep } = setup();
    requested(store, 'AAPL');
    store.articles.set(99, { ...article(99), id: 99, category: 'company' });
    store.links.add(`${store.idOf('AAPL')}:99`);

    const outcome = await loader.load(request('AAPL'), FIRST);

    expect(outcome).toMatchObject({ status: 'ready', received: 0, detail: 'sin noticias' });
    expect(store.statusOf('AAPL')).toMatchObject({ status: 'ready', fetchedAt: NEWS_NOW });
    expect(store.articles.has(99)).toBe(true);
    expect(store.links.has(`${store.idOf('AAPL')}:99`)).toBe(true);
    // Una lista vacía se pregunta dos veces, con la espera de 2 s entre ambas.
    expect(source!.companyCallsOf('AAPL')).toBe(2);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(2000);
  });

  it('una lista vacía pasajera: a la segunda pregunta llegan las noticias', async () => {
    const { store, source, loader, sleep } = setup();
    requested(store, 'AAPL');
    source!.setCompany('AAPL', [], articles(1, 3));

    const outcome = await loader.load(request('AAPL'), FIRST);

    expect(outcome).toMatchObject({ status: 'ready', received: 3, inserted: 3 });
    expect(source!.companyCallsOf('AAPL')).toBe(2);
    expect(sleep).toHaveBeenCalledOnce();
  });

  it('no pregunta dos veces si la primera ya trae noticias', async () => {
    const { store, source, loader, sleep } = setup();
    requested(store, 'AAPL');
    source!.setCompany('AAPL', articles(1, 1));

    await loader.load(request('AAPL'), FIRST);

    expect(source!.companyCallsOf('AAPL')).toBe(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  describe('qué noticias se guardan', () => {
    it('descarta las inválidas y las ya caducadas, y avisa de las inválidas', async () => {
      const { store, source, loader, logger } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', [
        article(1),
        article(2, { url: 'no-es-una-url' }),
        article(3, { publishedAt: new Date(NEWS_NOW.getTime() - 31 * DAY_MS) }),
        article(1),
      ]);

      const outcome = await loader.load(request('AAPL'), FIRST);

      expect(outcome).toMatchObject({ status: 'ready', received: 1, inserted: 1 });
      expect([...store.articles.keys()]).toEqual([1]);
      expect(logger.text('warn')).toContain('se descartan 1 noticias que no cumplen');
    });

    it('avisa si la propia BD descarta alguna', async () => {
      const { store, source, loader, logger } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', articles(1, 2));
      vi.spyOn(store, 'saveCompanyNews').mockResolvedValue({
        inserted: 1,
        promoted: 0,
        rejected: 1,
      });

      await loader.load(request('AAPL'), FIRST);

      expect(logger.text('warn')).toContain('la BD descartó 1 noticias');
    });
  });

  describe('qué se atiende', () => {
    it('una solicitud sin pendiente en la BD (aviso repetido) no descarga ni escribe', async () => {
      const { store, source, loader, logger } = setup();
      store.addInstrument('AAPL');
      store.setStatus('AAPL', { status: 'ready', fetchedAt: NEWS_NOW, requestedAt: null });

      const outcome = await loader.load(request('AAPL'), FIRST);

      expect(outcome.status).toBe('skipped');
      expect(source!.companyCalls).toHaveLength(0);
      expect(store.statusLog).toHaveLength(0);
      // Sin ruido: un aviso repetido es lo normal.
      expect(logger.messages).toHaveLength(0);
    });

    it('un valor sin fila de estado tampoco se descarga por un aviso', async () => {
      const { store, source, loader } = setup();
      store.addInstrument('AAPL');

      expect((await loader.load(request('AAPL'), FIRST)).status).toBe('skipped');
      expect(source!.companyCalls).toHaveLength(0);
    });

    it('la recuperación de un loading atascado descarga aunque no haya solicitud pendiente', async () => {
      const { store, source, loader } = setup();
      store.addInstrument('AAPL');
      store.setStatus('AAPL', { status: 'loading', requestedAt: null });
      source!.setCompany('AAPL', articles(1, 2));

      const outcome = await loader.load({ symbol: 'AAPL', trigger: 'recovery' }, FIRST);

      expect(outcome.status).toBe('ready');
      expect(store.statusOf('AAPL')?.status).toBe('ready');
    });

    it('un símbolo que no existe o está inactivo se ignora sin tocar la red', async () => {
      const { store, source, loader } = setup();
      store.addInstrument('OLD', { isActive: false });
      store.setStatus('OLD', { requestedAt: NEWS_NOW });

      expect((await loader.load(request('NOPE'), FIRST)).status).toBe('skipped');
      expect((await loader.load(request('OLD'), FIRST)).status).toBe('skipped');
      expect(source!.companyCalls).toHaveLength(0);
    });

    it.each([
      ['BTC/USD', 'crypto'],
      ['EUR/USD', 'forex'],
      ['SPX', 'index'],
    ] as const)(
      '%s (%s) no tiene noticias propias: unavailable sin tocar la red',
      async (symbol, type) => {
        const { store, source, loader } = setup();
        store.addInstrument(symbol, { type });
        store.setStatus(symbol, { requestedAt: new Date(NEWS_NOW.getTime() - MINUTE) });

        const outcome = await loader.load(request(symbol), FIRST);

        expect(outcome.status).toBe('unavailable');
        expect(store.statusOf(symbol)).toMatchObject({
          status: 'unavailable',
          message: MSG_NO_COMPANY_NEWS,
          requestedAt: null,
        });
        expect(source!.companyCalls).toHaveLength(0);
      },
    );

    it('un valor de Londres (CSPX.L) tampoco: sus noticias son las de su fuente', async () => {
      const { store, source, loader } = setup();
      store.addInstrument('CSPX.L', { type: 'etf' });
      store.setStatus('CSPX.L', { requestedAt: new Date(NEWS_NOW.getTime() - MINUTE) });

      const outcome = await loader.load(request('CSPX.L'), FIRST);

      expect(outcome.status).toBe('unavailable');
      expect(source!.companyCalls).toHaveLength(0);
    });
  });

  describe('sin clave de Finnhub', () => {
    it('termina unavailable con el mensaje de la clave y sin salir a la red', async () => {
      const { store, loader } = setup({ source: null });
      requested(store, 'AAPL');

      const outcome = await loader.load(request('AAPL'), FIRST);

      expect(outcome.status).toBe('unavailable');
      expect(store.statusOf('AAPL')).toMatchObject({
        status: 'unavailable',
        message: MSG_NO_KEY,
        requestedAt: null,
      });
    });

    it('el mensaje dice cómo arreglarlo', async () => {
      const { store, loader } = setup({ source: null });
      requested(store, 'AAPL');

      await loader.load(request('AAPL'), FIRST);

      const message = store.statusOf('AAPL')?.message ?? '';
      expect(message).toContain('FINNHUB_API_KEY');
      expect(message).toContain('.env');
      expect(message).toContain('reinicia');
    });
  });

  describe('una solicitud que llega durante la descarga', () => {
    it('queda pendiente: requested_at no se borra si es posterior al inicio', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', articles(1, 2));
      // Mientras se descarga, la API vuelve a pedirlo (requested_at más reciente que el inicio).
      const later = new Date(NEWS_NOW.getTime() + 1000);
      source!.onCompanyCall = () => store.setStatus('AAPL', { requestedAt: later });

      await loader.load(request('AAPL'), FIRST);

      expect(store.statusOf('AAPL')).toMatchObject({ status: 'ready', requestedAt: later });
    });

    it('una solicitud anterior o igual al inicio sí se da por atendida', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.onCompanyCall = () => store.setStatus('AAPL', { requestedAt: NEWS_NOW });

      await loader.load(request('AAPL'), FIRST);

      expect(store.statusOf('AAPL')?.requestedAt).toBeNull();
    });

    it('también al cerrar con un fallo definitivo', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', new FundamentalsError('plan', 'x', { status: 403 }));
      const later = new Date(NEWS_NOW.getTime() + 1000);
      source!.onCompanyCall = () => store.setStatus('AAPL', { requestedAt: later });

      await loader.load(request('AAPL'), FIRST);

      expect(store.statusOf('AAPL')).toMatchObject({ status: 'unavailable', requestedAt: later });
    });
  });

  describe('fallos', () => {
    it('un fallo transitorio con intentos pendientes se relanza (BullMQ reintenta) y queda loading', async () => {
      const { store, source, loader, logger } = setup();
      requested(store, 'AAPL');
      const error = new FundamentalsError('network', 'sin red');
      source!.setCompany('AAPL', error);

      await expect(loader.load(request('AAPL'), FIRST)).rejects.toBe(error);

      expect(store.statusOf('AAPL')?.status).toBe('loading');
      expect(store.statusOf('AAPL')?.requestedAt).not.toBeNull();
      expect(logger.text('warn')).toContain('intento 1 de 3, se reintentará');
    });

    it('el reintento que sale bien deja ready', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', new FundamentalsError('network', 'x'), articles(1, 2));

      await expect(loader.load(request('AAPL'), FIRST)).rejects.toThrow();
      const outcome = await loader.load(request('AAPL'), { attempt: 2, attempts: 3 });

      expect(outcome.status).toBe('ready');
      expect(store.statusOf('AAPL')).toMatchObject({ status: 'ready', requestedAt: null });
    });

    it('en el último intento un fallo transitorio queda en error con el mensaje genérico', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', new FundamentalsError('network', 'x'));

      const outcome = await loader.load(request('AAPL'), LAST);

      expect(outcome.status).toBe('error');
      expect(store.statusOf('AAPL')).toMatchObject({
        status: 'error',
        message: MSG_GENERIC,
        requestedAt: null,
      });
    });

    it('plan (403) es definitivo al primer intento: unavailable con el plan gratuito', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', new FundamentalsError('plan', 'x', { status: 403 }));

      const outcome = await loader.load(request('AAPL'), FIRST);

      expect(outcome.status).toBe('unavailable');
      expect(store.statusOf('AAPL')).toMatchObject({ status: 'unavailable', message: MSG_NO_PLAN });
      expect(MSG_NO_PLAN).toBe('Finnhub no da noticias de este valor con el plan gratuito.');
    });

    it('bad_request: unavailable, con su propio mensaje', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', new FundamentalsError('bad_request', 'x'));

      await loader.load(request('AAPL'), FIRST);

      expect(store.statusOf('AAPL')).toMatchObject({
        status: 'unavailable',
        message: MSG_BAD_REQUEST,
      });
    });

    it('auth: error que dice que la clave no es válida', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', new FundamentalsError('auth', 'x', { status: 401 }));

      await loader.load(request('AAPL'), FIRST);

      expect(store.statusOf('AAPL')).toMatchObject({ status: 'error', message: MSG_AUTH });
    });

    it('un error cualquiera (no de Finnhub) es reintentable y, agotado, genérico', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', new Error('connection reset'));

      await expect(loader.load(request('AAPL'), FIRST)).rejects.toThrow('connection reset');
      await loader.load(request('AAPL'), LAST);

      expect(store.statusOf('AAPL')).toMatchObject({ status: 'error', message: MSG_GENERIC });
    });

    it('conserva el fetched_at anterior ante un fallo definitivo', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL', 'ready');
      const before = store.statusOf('AAPL')?.fetchedAt;
      source!.setCompany('AAPL', new FundamentalsError('plan', 'x', { status: 403 }));

      await loader.load(request('AAPL'), FIRST);

      expect(before).toBeInstanceOf(Date);
      expect(store.statusOf('AAPL')?.fetchedAt).toEqual(before);
    });

    it('si falla al guardar, no deja noticias a medias (nada guardado) y se reintenta', async () => {
      const { store, source, loader } = setup();
      requested(store, 'AAPL');
      source!.setCompany('AAPL', articles(1, 3));
      store.failSaveWith = new Error('deadlock detected');

      await expect(loader.load(request('AAPL'), FIRST)).rejects.toThrow('deadlock');

      expect(store.articles.size).toBe(0);
    });

    it('nunca deja ni en el mensaje del usuario ni en el log la clave, la URL ni el texto original', async () => {
      const { store, source, loader, logger } = setup();
      requested(store, 'AAPL');
      const raw =
        'GET https://finnhub.io/api/v1/company-news?symbol=AAPL&token=SECRET_TOKEN_123 falló: 403';
      source!.setCompany('AAPL', new FundamentalsError('plan', raw, { status: 403 }));

      await loader.load(request('AAPL'), FIRST);

      const visible = `${store.statusOf('AAPL')?.message}\n${logger.text()}`;
      expect(visible).not.toContain('SECRET_TOKEN_123');
      expect(visible).not.toContain('https://');
      expect(store.statusOf('AAPL')?.message).not.toContain('403');
    });
  });
});

describe('describeNewsError', () => {
  it('muestra el código y el mensaje de un error de Finnhub', () => {
    expect(describeNewsError(new FundamentalsError('network', 'sin respuesta'))).toBe(
      'network: sin respuesta',
    );
  });

  it('sustituye las direcciones y oculta las claves', () => {
    const text = describeNewsError(
      new FundamentalsError('provider', 'falló https://x.example/a?token=abc123 ok'),
    );
    expect(text).not.toContain('https://');
    expect(text).not.toContain('abc123');
    expect(text).toContain('(url)');
  });

  it('un error cualquiera también pierde sus direcciones', () => {
    expect(describeNewsError(new Error('no se pudo abrir postgres://u:p@host/db'))).not.toContain(
      'postgres://',
    );
  });
});
