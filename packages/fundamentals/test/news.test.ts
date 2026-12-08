import { describe, expect, it } from 'vitest';

import {
  FINNHUB_NEWS_CATEGORIES,
  FinnhubClient,
  RequestLimiter,
  type FinnhubNewsArticle,
  type FinnhubNewsCategory,
} from '../src';
import {
  TEST_API_KEY,
  createFakeClock,
  createFetchStub,
  failureOf,
  fixture,
  jsonResponse,
} from './helpers';

type Handler = Parameters<typeof createFetchStub>[0];

/** 2026-12-07T10:00:00Z: el reloj de las fixtures (sus `datetime` son relativos a esta hora). */
const START = '2026-12-07T10:00:00Z';
const NOW_S = Date.parse(START) / 1000;

/** Responde con las fixtures de noticias según el endpoint y la categoría. */
const newsRouter: Handler = (call) => {
  if (call.url.pathname.endsWith('/company-news')) {
    return jsonResponse(fixture('finnhub', `company-news_${call.param('symbol')}`));
  }
  return jsonResponse(fixture('finnhub', `news_${call.param('category')}`));
};

function newClient(handler: Handler = newsRouter, start = START) {
  const clock = createFakeClock(start);
  const stub = createFetchStub(handler);
  const client = new FinnhubClient({ apiKey: TEST_API_KEY, fetch: stub.fetch, now: clock.now });
  return { client, clock, ...stub };
}

const RANGE = { from: new Date('2026-11-30T00:00:00Z'), to: new Date('2026-12-07T00:00:00Z') };

/** ¿Queda algún carácter de control, bidi o de ancho cero? (Los espacios en blanco no cuentan.) */
function hasInvisibleCharacter(text: string): boolean {
  return [...text].some((char) => {
    const code = char.charCodeAt(0);
    return (
      code < 9 ||
      (code > 13 && code < 32) ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2060 && code <= 0x2069) ||
      code === 0xfeff
    );
  });
}

/** Noticia mínima válida para respuestas inventadas dentro de un test. */
function row(overrides: Record<string, unknown> = {}) {
  return {
    category: 'top news',
    datetime: NOW_S - 60,
    headline: 'Titular de prueba',
    id: 100_000_001,
    image: '',
    related: '',
    source: 'Example Wire',
    summary: '',
    url: 'https://news.example.com/x',
    ...overrides,
  };
}

describe('FinnhubClient.getMarketNews: petición', () => {
  it('GET /news?category= con la clave solo en la cabecera', async () => {
    const { client, calls } = newClient();
    await client.getMarketNews('general');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.href).toBe('https://finnhub.io/api/v1/news?category=general');
    expect(calls[0]?.headers.get('x-finnhub-token')).toBe(TEST_API_KEY);
    expect(calls[0]?.headers.get('accept')).toBe('application/json');
    expect(calls[0]?.url.href).not.toContain(TEST_API_KEY);
    expect(calls[0]?.url.searchParams.has('symbol')).toBe(false);
    expect(calls[0]?.signal).toBeDefined();
  });

  it.each(FINNHUB_NEWS_CATEGORIES)('pide la categoría %s', async (category) => {
    const { client, calls } = newClient(() => jsonResponse([]));
    expect(await client.getMarketNews(category)).toEqual([]);
    expect(calls[0]?.url.pathname).toBe('/api/v1/news');
    expect(calls[0]?.param('category')).toBe(category);
    expect([...(calls[0]?.url.searchParams.keys() ?? [])]).toEqual(['category']);
  });

  it('las categorías son las cuatro de Finnhub', () => {
    expect([...FINNHUB_NEWS_CATEGORIES]).toEqual(['general', 'crypto', 'forex', 'merger']);
  });

  it('una categoría que no existe da bad_request sin salir a la red', async () => {
    const { client, calls } = newClient();
    for (const bad of ['sports', '', 'GENERAL', 'general&token=x', undefined, null, 5]) {
      const error = await failureOf(() => client.getMarketNews(bad as FinnhubNewsCategory));
      expect(error.code).toBe('bad_request');
      expect(error.retryable).toBe(false);
    }
    expect(calls).toHaveLength(0);
  });
});

describe('FinnhubClient.getMarketNews: respuesta', () => {
  it('las noticias generales salen limpias, sin duplicados y de la más reciente a la más antigua', async () => {
    const { client } = newClient();
    const articles = await client.getMarketNews('general');

    // 13 filas: la 143210010 está repetida y se queda la primera.
    expect(articles).toHaveLength(12);
    expect(articles.map((a) => a.providerId)).toEqual([
      143_210_012, 143_210_011, 143_210_010, 143_210_009, 143_210_008, 143_210_007, 143_210_006,
      143_210_005, 143_210_004, 143_210_003, 143_210_002, 143_210_001,
    ]);
    const times = articles.map((a) => a.publishedAt.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));

    expect(articles[0]).toEqual<FinnhubNewsArticle>({
      providerId: 143_210_012,
      headline: 'Globex Logistics trims delivery times as port backlog eases',
      summary:
        'Globex Logistics said average delivery times fell for a third straight month as congestion at major ports eased.',
      source: 'Example Wire',
      url: 'https://news.example.com/markets/globex-delivery-times',
      publishedAt: new Date((NOW_S - 600) * 1000),
    });
  });

  it('Reuters: pierde el sufijo del titular y el resumen que lo repite es null', async () => {
    const { client } = newClient();
    const reuters = (await client.getMarketNews('general')).find(
      (a) => a.providerId === 143_210_011,
    );
    expect(reuters).toMatchObject({
      headline: 'Initech posts wider quarterly loss, shares slide',
      source: 'Reuters',
      summary: null,
    });
  });

  it('HTML y entidades: texto plano', async () => {
    const { client } = newClient();
    const byId = new Map((await client.getMarketNews('general')).map((a) => [a.providerId, a]));
    expect(byId.get(143_210_010)).toMatchObject({
      headline: 'Acme Foods to cut 12% of product lines & name new CFO',
      summary:
        'Acme Foods said on Monday it would "streamline" its snack lineup. The company also named a new finance chief & reiterated its full-year guidance.',
    });
    expect(byId.get(143_210_009)).toMatchObject({
      headline: 'Contoso\'s "cloud" unit tops estimates',
      summary:
        'Revenue from the unit rose 14% – faster than the 11% analysts expected – the company said in a statement.',
    });
    expect(byId.get(143_210_005)?.summary).toBe(
      'Short note on the Litware talks. Details to follow — no terms were disclosed.',
    );
    expect(byId.get(143_210_003)).toMatchObject({
      headline: 'S&P 500 futures edge higher as traders await jobs data',
      summary:
        'Futures tied to the S&P 500 rose 0.2% while investors waited for Friday’s jobs report. Shares of AT&T were flat.',
    });
    expect(byId.get(143_210_002)?.summary).toBe(
      'Lucerne Mining said it halted output while inspectors reviewed ventilation systems. Read more',
    );
    expect(byId.get(143_210_001)?.summary).toBe(
      'Proseware said the board proposed a 4-for-1 split. A vote is expected in the spring.',
    );
  });

  it('el ID repetido conserva la primera noticia', async () => {
    const { client } = newClient();
    const acme = (await client.getMarketNews('general')).filter(
      (a) => a.providerId === 143_210_010,
    );
    expect(acme).toHaveLength(1);
    expect(acme[0]?.url).toBe('https://gazette.example.org/business/acme-foods-product-lines');
  });

  it('sufijo " | Medio", URL http, medio vacío y resumen que solo repite el titular', async () => {
    const { client } = newClient();
    const byId = new Map((await client.getMarketNews('general')).map((a) => [a.providerId, a]));
    // " | Demo Gazette" fuera; resumen vacío -> null; la URL http se conserva.
    expect(byId.get(143_210_007)).toMatchObject({
      headline: 'Fabrikam names interim chief',
      summary: null,
      url: 'http://gazette.example.org/people/fabrikam-interim-chief',
    });
    // Medio vacío -> host sin www.; el resumen es un recorte del titular.
    expect(byId.get(143_210_006)).toMatchObject({ source: 'example.org', summary: null });
    // El resumen es el titular más el medio.
    expect(byId.get(143_210_008)).toMatchObject({ source: 'Example Wire', summary: null });
  });

  it('el resumen largo se recorta a 280 caracteres, en palabra y con elipsis', async () => {
    const { client } = newClient();
    const article = (await client.getMarketNews('general')).find(
      (a) => a.providerId === 143_210_004,
    );
    const summary = article?.summary ?? '';
    expect(summary.length).toBeLessThanOrEqual(280);
    expect(summary.length).toBeGreaterThan(200);
    expect(summary).toMatch(/[a-z]…$/);
    expect(summary).not.toMatch(/<|&[a-z#]/);
  });

  it('ningún texto conserva etiquetas, entidades, controles ni dobles espacios', async () => {
    const { client } = newClient();
    for (const category of ['general', 'crypto'] as const) {
      for (const article of await client.getMarketNews(category)) {
        for (const text of [article.headline, article.summary ?? '', article.source]) {
          expect(text, text).not.toMatch(/<\/?[a-z!]/i);
          expect(text, text).not.toMatch(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/i);
          expect(hasInvisibleCharacter(text), text).toBe(false);
          expect(text, text).not.toMatch(/\s{2}|^\s|\s$/);
        }
        expect(article.url).toMatch(/^https?:\/\//);
        expect(Number.isInteger(article.providerId)).toBe(true);
      }
    }
  });

  it('crypto: bidi, ancho cero y NUL fuera; HTML escapado sin etiquetas; empate por ID', async () => {
    const { client, calls } = newClient();
    const articles = await client.getMarketNews('crypto');
    expect(calls[0]?.param('category')).toBe('crypto');
    expect(articles).toHaveLength(6);
    // Mismo `datetime` en los dos primeros: gana el ID mayor.
    expect(articles.slice(0, 2).map((a) => a.providerId)).toEqual([143_220_006, 143_220_005]);
    const byId = new Map(articles.map((a) => [a.providerId, a]));
    expect(byId.get(143_220_006)?.summary).toBe(
      'The vote passed with 71% in favor, according to the network’s governance dashboard.',
    );
    expect(byId.get(143_220_005)?.summary).toBe(
      'Examplecoin rose 6% on Sunday, led by retail demand.',
    );
    expect(byId.get(143_220_004)).toMatchObject({
      headline: 'Exchange ledger audit finds no shortfall, firm says again',
      summary: 'The audit covered 30 wallets. Results will be published next week.',
    });
    expect(byId.get(143_220_003)).toMatchObject({
      headline: 'Sample Bank to let clients hold digital tokens',
      summary: null,
    });
    expect(byId.get(143_220_002)?.summary).toBe(
      'Difficulty rose 3.1% at the latest adjustment. 🚀',
    );
  });

  it('una lista vacía (que Finnhub da a veces de forma pasajera) es [] sin error', async () => {
    const { client, calls } = newClient(() => jsonResponse([]));
    expect(await client.getMarketNews('general')).toEqual([]);
    expect(calls).toHaveLength(1); // no reintenta: es cosa del worker
  });

  it('la fecha "futura" y "antigua" se miran con el reloj del cliente', async () => {
    const response = [
      row({ id: 1, datetime: NOW_S + 23 * 3600 }),
      row({ id: 2, datetime: NOW_S + 25 * 3600 }),
      row({ id: 3, datetime: Date.UTC(1999, 11, 31) / 1000 }),
      row({ id: 4, datetime: Date.UTC(2000, 0, 1) / 1000 }),
    ];
    const { client, clock } = newClient(() => jsonResponse(response));
    expect((await client.getMarketNews('forex')).map((a) => a.providerId)).toEqual([1, 4]);
    clock.advance(2 * 3600_000); // dos horas después, la fila 2 ya no está "a más de un día"
    expect((await client.getMarketNews('forex')).map((a) => a.providerId)).toEqual([2, 1, 4]);
  });

  it('repara el UTF-8 que Finnhub entrega leído como Latin-1 (titular, resumen y medio)', async () => {
    // Como llega de algunas fuentes: los bytes UTF-8 de `’` (E2 80 99) salen como `â\u0080\u0099`.
    const garble = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
    const response = [
      row({
        id: 11,
        headline: garble('Japan’s Nikkei closes higher'),
        summary: garble('Tokyo shares rose “sharply” – led by exporters.'),
        source: garble('Café Wire'),
      }),
      // El resumen solo repite el titular, cada uno con su codificación.
      row({
        id: 12,
        datetime: NOW_S - 120,
        headline: 'Yen’s slide pauses',
        summary: garble('Yen’s slide pauses'),
      }),
    ];
    const { client } = newClient(() => jsonResponse(response));
    for (const articles of [
      await client.getMarketNews('general'),
      await client.getCompanyNews('AAPL', RANGE),
    ]) {
      expect(articles.map((a) => [a.providerId, a.headline, a.summary, a.source])).toEqual([
        [
          11,
          'Japan’s Nikkei closes higher',
          'Tokyo shares rose “sharply” – led by exporters.',
          'Café Wire',
        ],
        [12, 'Yen’s slide pauses', null, 'Example Wire'],
      ]);
    }
  });

  it('descarta lo inválido sin lanzar y devuelve lo demás', async () => {
    const { client } = newClient(() =>
      jsonResponse([
        row({ id: 'x' }),
        row({ id: 7, url: 'javascript:alert(1)' }),
        row({ id: 8, headline: '<p></p>' }),
        null,
        row({ id: 9 }),
      ]),
    );
    expect((await client.getMarketNews('merger')).map((a) => a.providerId)).toEqual([9]);
  });
});

describe('FinnhubClient.getCompanyNews: petición', () => {
  it('GET /company-news?symbol=&from=&to= con fechas YYYY-MM-DD y la clave en la cabecera', async () => {
    const { client, calls } = newClient();
    await client.getCompanyNews('AAPL', RANGE);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.href).toBe(
      'https://finnhub.io/api/v1/company-news?symbol=AAPL&from=2026-11-30&to=2026-12-07',
    );
    expect(calls[0]?.headers.get('x-finnhub-token')).toBe(TEST_API_KEY);
    expect(calls[0]?.url.href).not.toContain(TEST_API_KEY);
    expect(calls[0]?.signal).toBeDefined();
  });

  it('normaliza el símbolo y admite la clase con punto (BRK.B)', async () => {
    const { client, calls } = newClient(() => jsonResponse([]));
    await client.getCompanyNews(' brk.b ', RANGE);
    expect(calls[0]?.param('symbol')).toBe('BRK.B');
    await client.getCompanyNews('CSPX.L', RANGE);
    expect(calls[1]?.param('symbol')).toBe('CSPX.L');
  });

  it('las fechas son el día UTC de cada extremo, no el local', async () => {
    const { client, calls } = newClient(() => jsonResponse([]));
    await client.getCompanyNews('AAPL', {
      from: new Date('2026-12-01T23:59:59.999Z'),
      to: new Date('2026-12-08T04:30:00-05:00'), // 09:30 UTC
    });
    await client.getCompanyNews('AAPL', {
      from: new Date('2026-12-02T00:00:00+14:00'), // 2026-12-01 10:00 UTC
      to: new Date('2026-12-02T00:00:00Z'),
    });
    expect([calls[0]?.param('from'), calls[0]?.param('to')]).toEqual(['2026-12-01', '2026-12-08']);
    expect([calls[1]?.param('from'), calls[1]?.param('to')]).toEqual(['2026-12-01', '2026-12-02']);
  });

  it('el mismo día en los dos extremos es un rango válido, aunque la hora de from sea posterior', async () => {
    const { client, calls } = newClient(() => jsonResponse([]));
    await client.getCompanyNews('AAPL', {
      from: new Date('2026-12-07T23:00:00Z'),
      to: new Date('2026-12-07T01:00:00Z'),
    });
    expect([calls[0]?.param('from'), calls[0]?.param('to')]).toEqual(['2026-12-07', '2026-12-07']);
  });

  it('un rango invertido o una fecha inválida dan bad_request sin salir a la red', async () => {
    const { client, calls } = newClient();
    const bad: unknown[] = [
      { from: new Date('2026-12-08T00:00:00Z'), to: new Date('2026-12-07T23:59:59Z') },
      { from: new Date('2027-01-01T00:00:00Z'), to: new Date('2026-01-01T00:00:00Z') },
      { from: new Date('nope'), to: new Date('2026-12-07T00:00:00Z') },
      { from: new Date('2026-12-07T00:00:00Z'), to: new Date(Number.NaN) },
      { from: new Date(8.64e15), to: new Date(8.64e15) }, // año 275760: no cabe en YYYY
      { from: new Date(-8.64e15), to: new Date('2026-12-07T00:00:00Z') },
      { from: '2026-11-30', to: '2026-12-07' },
      { from: Date.parse('2026-11-30'), to: Date.parse('2026-12-07') },
      { from: new Date('2026-11-30T00:00:00Z') },
      {},
      null,
      undefined,
    ];
    for (const range of bad) {
      const error = await failureOf(() =>
        client.getCompanyNews('AAPL', range as Parameters<typeof client.getCompanyNews>[1]),
      );
      expect(error.code).toBe('bad_request');
      expect(error.retryable).toBe(false);
    }
    expect(calls).toHaveLength(0);
  });

  it('un símbolo inválido da bad_request sin salir a la red', async () => {
    const { client, calls } = newClient();
    for (const symbol of ['', ' ', '../x', 'A B', 'AAPL&from=2000-01-01', 'x'.repeat(30)]) {
      expect((await failureOf(() => client.getCompanyNews(symbol, RANGE))).code).toBe(
        'bad_request',
      );
    }
    expect(calls).toHaveLength(0);
  });
});

describe('FinnhubClient.getCompanyNews: respuesta', () => {
  it('las noticias de la empresa salen limpias y ordenadas, con el ID mayor primero en los empates', async () => {
    const { client } = newClient();
    const articles = await client.getCompanyNews('AAPL', RANGE);
    expect(articles).toHaveLength(8);
    // Tres noticias con el mismo `datetime`: 143230007, 143230006 y 143230005.
    expect(articles.map((a) => a.providerId)).toEqual([
      143_230_008, 143_230_007, 143_230_006, 143_230_005, 143_230_004, 143_230_003, 143_230_002,
      143_230_001,
    ]);
    expect(articles[0]).toEqual<FinnhubNewsArticle>({
      providerId: 143_230_008,
      headline: 'Device maker schedules product event for next week',
      summary: "Invitations went out on Monday for an event at the company's campus.",
      source: 'Example Wire',
      url: expect.stringMatching(/^https:\/\/finnhub\.io\/api\/news\?id=[0-9a-f]{12}$/) as string,
      publishedAt: new Date((NOW_S - 1200) * 1000),
    });
  });

  it('Reuters, HTML, titular de 425 caracteres (no se recorta) y resumen de 5 300', async () => {
    const { client } = newClient();
    const byId = new Map(
      (await client.getCompanyNews('AAPL', RANGE)).map((a) => [a.providerId, a]),
    );
    expect(byId.get(143_230_007)).toMatchObject({
      headline: 'Supplier says holiday orders for phones are on track',
      summary: null,
    });
    expect(byId.get(143_230_006)?.summary).toBe(
      'The analyst cut the forecast by 2%. The rating was unchanged.',
    );
    expect(byId.get(143_230_003)?.summary).toBeNull(); // resumen vacío
    const huge = byId.get(143_230_005)?.summary ?? '';
    expect(fixture<{ summary: string }[]>('finnhub', 'company-news_AAPL')[3]?.summary).toHaveLength(
      5300,
    );
    expect(huge.length).toBeLessThanOrEqual(280);
    expect(huge.endsWith('…')).toBe(true);
    expect(byId.get(143_230_004)?.headline).toHaveLength(425);
  });

  it('un símbolo que Finnhub no conoce (200 con []) da []', async () => {
    const { client } = newClient(() => jsonResponse([]));
    expect(await client.getCompanyNews('ZZZZ', RANGE)).toEqual([]);
  });
});

describe('FinnhubClient: errores de las noticias', () => {
  const failing =
    (status: number, body: unknown = {}): Handler =>
    () =>
      jsonResponse(body, { status });

  const methods: [string, (client: FinnhubClient) => Promise<unknown>][] = [
    ['getMarketNews', (client) => client.getMarketNews('general')],
    ['getCompanyNews', (client) => client.getCompanyNews('AAPL', RANGE)],
  ];

  it('403 (Londres): plan, no reintentable', async () => {
    const { client } = newClient(
      failing(403, { error: "You don't have access to this resource." }),
    );
    const error = await failureOf(() => client.getCompanyNews('CSPX.L', RANGE));
    expect(error).toMatchObject({ code: 'plan', status: 403, retryable: false });
    expect(error.message).toMatch(/\/company-news/);
    expect(error.message).toMatch(/plan/);
  });

  describe.each(methods)('%s', (_name, call) => {
    it('429: rate_limit reintentable', async () => {
      const { client } = newClient(failing(429, { error: 'API limit reached' }));
      const error = await failureOf(() => call(client));
      expect(error).toMatchObject({ code: 'rate_limit', status: 429, retryable: true });
    });

    it('401: auth', async () => {
      const { client } = newClient(failing(401, { error: 'Invalid API key' }));
      expect(await failureOf(() => call(client))).toMatchObject({ code: 'auth', retryable: false });
    });

    it('5xx: provider reintentable', async () => {
      const { client } = newClient(failing(503));
      expect(await failureOf(() => call(client))).toMatchObject({
        code: 'provider',
        retryable: true,
      });
    });

    it('un 200 con { error } es un error', async () => {
      const { client } = newClient(() => jsonResponse({ error: 'Symbol not supported' }));
      expect((await failureOf(() => call(client))).code).toBe('bad_request');
    });

    it.each([
      ['un objeto', {}],
      ['un objeto con la lista dentro', { news: [] }],
      ['null', null],
      ['un texto', 'hola'],
      ['un número', 5],
    ])('un cuerpo que es %s: error provider', async (_what, body) => {
      const { client } = newClient(() => jsonResponse(JSON.stringify(body)));
      const error = await failureOf(() => call(client));
      expect(error.code).toBe('provider');
      expect(error.message).toMatch(/lista/);
    });

    it('una respuesta que no es JSON: error provider', async () => {
      const { client } = newClient(() => new Response('<html></html>', { status: 200 }));
      expect((await failureOf(() => call(client))).code).toBe('provider');
    });

    it('red y tiempo de espera: network reintentable', async () => {
      const down = newClient(() => {
        throw new TypeError('fetch failed');
      });
      expect(await failureOf(() => call(down.client))).toMatchObject({
        code: 'network',
        retryable: true,
      });
      const slow = newClient(() => {
        throw Object.assign(new Error('x'), { name: 'TimeoutError' });
      });
      expect((await failureOf(() => call(slow.client))).message).toMatch(/Tiempo de espera/);
    });

    const leaky: [string, Handler][] = [
      [
        'un fallo de red que repite la clave',
        () => {
          throw new TypeError(`fallo con ${TEST_API_KEY}`);
        },
      ],
      ['un 401 que repite la clave', failing(401, { error: `Invalid key ${TEST_API_KEY}` })],
      [
        'un 403 que repite la clave codificada',
        failing(403, { error: encodeURIComponent(TEST_API_KEY) }),
      ],
      [
        'un 200 con error que repite la clave',
        () => jsonResponse({ error: `bad ${TEST_API_KEY}` }),
      ],
      ['un 500 que repite la clave', failing(500, { error: TEST_API_KEY })],
    ];

    it.each(leaky)('redacta la clave en %s', async (_case, handler) => {
      const { client } = newClient(handler);
      const error = await failureOf(() => call(client));
      const text = `${error.message} ${error.stack ?? ''} ${JSON.stringify(error)}`;
      expect(text).not.toContain(TEST_API_KEY);
      expect(text).not.toContain(encodeURIComponent(TEST_API_KEY));
    });
  });

  it('la clave nunca va en la URL ni en los parámetros de ninguna petición de noticias', async () => {
    const { client, calls } = newClient();
    await client.getMarketNews('general');
    await client.getCompanyNews('AAPL', RANGE);
    for (const call of calls) {
      expect(call.url.href).not.toContain(TEST_API_KEY);
      expect(call.url.search).not.toMatch(/token|apikey|key/i);
      expect(call.headers.get('x-finnhub-token')).toBe(TEST_API_KEY);
    }
  });
});

describe('FinnhubClient: las noticias comparten el limitador con el resto', () => {
  function limitedClient(handler: Handler = () => jsonResponse([])) {
    const clock = createFakeClock(START);
    const stub = createFetchStub(handler);
    const limiter = new RequestLimiter({
      maxRequests: 50,
      windowMs: 60_000,
      now: clock.now,
      sleep: clock.sleep,
    });
    const client = new FinnhubClient({
      apiKey: TEST_API_KEY,
      fetch: stub.fetch,
      limiter,
      now: clock.now,
    });
    return { client, clock, ...stub };
  }

  it('50 peticiones mezcladas por minuto; la 51 espera, sea de noticias o de fundamentales', async () => {
    const { client, clock, calls } = limitedClient();
    const start = clock.now();
    for (let i = 0; i < 20; i++) await client.getMarketNews('general');
    for (let i = 0; i < 20; i++) await client.getCompanyNews('AAPL', RANGE);
    for (let i = 0; i < 10; i++) await client.getProfile('AAPL');
    expect(calls).toHaveLength(50);
    expect(clock.sleeps).toEqual([]);
    expect(clock.now() - start).toBe(0);

    await client.getMarketNews('crypto');
    expect(clock.now() - start).toBe(60_000);
    expect(calls).toHaveLength(51);
  });

  it('las noticias también esperan si los fundamentales ya agotaron la ventana', async () => {
    const { client, clock } = limitedClient();
    const start = clock.now();
    for (let i = 0; i < 50; i++) await client.getRecommendations('AAPL');
    await client.getCompanyNews('AAPL', RANGE);
    expect(clock.now() - start).toBe(60_000);
  });

  it('una petición rechazada por los argumentos no gasta cupo', async () => {
    const { client, clock, calls } = limitedClient();
    for (let i = 0; i < 100; i++) {
      await failureOf(() => client.getMarketNews('nope' as FinnhubNewsCategory));
      await failureOf(() => client.getCompanyNews('AAPL', { from: RANGE.to, to: RANGE.from }));
      await failureOf(() => client.getCompanyNews('A B', RANGE));
    }
    expect(calls).toHaveLength(0);
    for (let i = 0; i < 50; i++) await client.getMarketNews('general');
    expect(clock.sleeps).toEqual([]);
  });

  it('una petición fallida (429) sí cuenta', async () => {
    const { client, calls } = limitedClient(() => jsonResponse({ error: 'x' }, { status: 429 }));
    await failureOf(() => client.getMarketNews('general'));
    await failureOf(() => client.getCompanyNews('AAPL', RANGE));
    expect(calls).toHaveLength(2);
  });
});
