import { describe, expect, it } from 'vitest';

import {
  FINNHUB_CALENDAR_MAX_ROWS,
  FinnhubClient,
  RequestLimiter,
  type FinnhubCalendarEvent,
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

const START = '2026-12-07T10:00:00Z';

/** La semana de la fixture: del lunes 7 al domingo 13 de diciembre de 2026. */
const RANGE = { from: new Date('2026-12-07T00:00:00Z'), to: new Date('2026-12-13T00:00:00Z') };

const marketFixture: Handler = () => jsonResponse(fixture('finnhub', 'calendar_market'));

function newClient(handler: Handler = marketFixture, start = START) {
  const clock = createFakeClock(start);
  const stub = createFetchStub(handler);
  const client = new FinnhubClient({ apiKey: TEST_API_KEY, fetch: stub.fetch, now: clock.now });
  return { client, clock, ...stub };
}

/** Fila válida de la semana de `RANGE`, con un símbolo distinto por índice. */
function row(index: number, overrides: Record<string, unknown> = {}) {
  return {
    date: '2026-12-09',
    epsActual: null,
    epsEstimate: 0.5,
    hour: 'amc',
    quarter: 2,
    revenueActual: null,
    revenueEstimate: 1_000_000,
    symbol: `Z${index}`,
    year: 2027,
    ...overrides,
  };
}

describe('FinnhubClient.getEarningsCalendar: petición', () => {
  it('GET /calendar/earnings?from=&to= sin símbolo, con la clave solo en la cabecera', async () => {
    const { client, calls } = newClient();
    await client.getEarningsCalendar(RANGE);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url.href).toBe(
      'https://finnhub.io/api/v1/calendar/earnings?from=2026-12-07&to=2026-12-13',
    );
    expect(calls[0]?.url.searchParams.has('symbol')).toBe(false);
    expect([...(calls[0]?.url.searchParams.keys() ?? [])]).toEqual(['from', 'to']);
    expect(calls[0]?.headers.get('x-finnhub-token')).toBe(TEST_API_KEY);
    expect(calls[0]?.headers.get('accept')).toBe('application/json');
    expect(calls[0]?.url.href).not.toContain(TEST_API_KEY);
    expect(calls[0]?.signal).toBeDefined();
  });

  it('las fechas son el día UTC de cada extremo, no el local', async () => {
    const { client, calls } = newClient(() => jsonResponse({ earningsCalendar: [] }));
    await client.getEarningsCalendar({
      from: new Date('2026-12-01T23:59:59.999Z'),
      to: new Date('2026-12-08T04:30:00-05:00'), // 09:30 UTC
    });
    await client.getEarningsCalendar({
      from: new Date('2026-12-02T00:00:00+14:00'), // 2026-12-01 10:00 UTC
      to: new Date('2026-12-02T00:00:00Z'),
    });
    expect([calls[0]?.param('from'), calls[0]?.param('to')]).toEqual(['2026-12-01', '2026-12-08']);
    expect([calls[1]?.param('from'), calls[1]?.param('to')]).toEqual(['2026-12-01', '2026-12-02']);
  });

  it('un solo día es un rango válido, aunque la hora de from sea posterior a la de to', async () => {
    const { client, calls } = newClient(() => jsonResponse({ earningsCalendar: [] }));
    await client.getEarningsCalendar({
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
      { from: '2026-12-01', to: '2026-12-07' },
      { from: Date.parse('2026-12-01'), to: Date.parse('2026-12-07') },
      { from: new Date('2026-12-01T00:00:00Z') },
      {},
      null,
      undefined,
    ];
    for (const range of bad) {
      const error = await failureOf(() =>
        client.getEarningsCalendar(range as Parameters<typeof client.getEarningsCalendar>[0]),
      );
      expect(error.code).toBe('bad_request');
      expect(error.retryable).toBe(false);
      expect(error.message).toMatch(/calendario/);
    }
    expect(calls).toHaveLength(0);
  });
});

describe('FinnhubClient.getEarningsCalendar: respuesta', () => {
  it('devuelve los eventos limpios, sin duplicados, por fecha y luego símbolo', async () => {
    const { client } = newClient();
    const calendar = await client.getEarningsCalendar(RANGE);
    const raw = fixture<{ earningsCalendar: unknown[] }>('finnhub', 'calendar_market');

    expect(calendar.received).toBe(raw.earningsCalendar.length);
    expect(calendar.received).toBe(26);
    expect(calendar.truncated).toBe(false);
    // 26 filas: ZPPI, ZMSS y ZDUP salen repetidas el mismo día; ZREX son dos días distintos.
    expect(calendar.events).toHaveLength(23);
    expect(calendar.events.map((e) => `${e.date} ${e.symbol}`)).toEqual([
      '2026-12-07 ZNOR',
      '2026-12-07 ZPPI',
      '2026-12-07 ZSML',
      '2026-12-07 ZTAL',
      '2026-12-08 ZACM',
      '2026-12-08 ZGLX',
      '2026-12-08 ZINI',
      '2026-12-08 ZMSS',
      '2026-12-08 ZWNG',
      '2026-12-09 ZBF.B',
      '2026-12-09 ZDUP',
      '2026-12-09 ZFAB',
      '2026-12-09 ZLIT',
      '2026-12-09 ZORX',
      '2026-12-10 ZCON',
      '2026-12-10 ZLUC',
      '2026-12-10 ZPRO',
      '2026-12-10 ZREX',
      '2026-12-11 ZAAA',
      '2026-12-11 ZBBB',
      '2026-12-11 ZCCC',
      '2026-12-11 ZREX',
      '2026-12-12 ZWKD',
    ]);
  });

  it('un evento con datos reales y otro solo con estimaciones', async () => {
    const { client } = newClient();
    const byKey = new Map(
      (await client.getEarningsCalendar(RANGE)).events.map((e) => [`${e.date} ${e.symbol}`, e]),
    );
    expect(byKey.get('2026-12-07 ZNOR')).toEqual<FinnhubCalendarEvent>({
      symbol: 'ZNOR',
      date: '2026-12-07',
      hour: 'amc',
      fiscalYear: 2027,
      fiscalQuarter: 1,
      epsEstimate: 0.42,
      epsActual: 0.47,
      revenueEstimate: 1_250_000_000,
      revenueActual: 1_310_000_000,
    });
    expect(byKey.get('2026-12-09 ZORX')).toEqual<FinnhubCalendarEvent>({
      symbol: 'ZORX',
      date: '2026-12-09',
      hour: 'amc',
      fiscalYear: 2027, // el Q2 de 2027 en diciembre de 2026
      fiscalQuarter: 2,
      epsEstimate: 1.64,
      epsActual: null,
      revenueEstimate: 76_000_000_000,
      revenueActual: null,
    });
  });

  it('hora vacía es null, y las demás horas se conservan', async () => {
    const { client } = newClient();
    const byKey = new Map(
      (await client.getEarningsCalendar(RANGE)).events.map((e) => [`${e.date} ${e.symbol}`, e]),
    );
    expect(byKey.get('2026-12-07 ZSML')?.hour).toBeNull();
    expect(byKey.get('2026-12-10 ZCON')?.hour).toBe('amc');
    expect(byKey.get('2026-12-08 ZGLX')?.hour).toBe('bmo');
    expect(byKey.get('2026-12-08 ZINI')?.hour).toBe('dmh');
    const hours = [...byKey.values()].map((e) => e.hour);
    expect(hours.filter((hour) => hour === null).length).toBeGreaterThan(5);
  });

  it('una empresa pequeña con todo a null se conserva, con los números a null', async () => {
    const { client } = newClient();
    const small = (await client.getEarningsCalendar(RANGE)).events.find((e) => e.symbol === 'ZSML');
    expect(small).toEqual<FinnhubCalendarEvent>({
      symbol: 'ZSML',
      date: '2026-12-07',
      hour: null,
      fiscalYear: 2026,
      fiscalQuarter: 3,
      epsEstimate: null,
      epsActual: null,
      revenueEstimate: null,
      revenueActual: null,
    });
  });

  it('símbolos con punto', async () => {
    const { client } = newClient();
    const events = (await client.getEarningsCalendar(RANGE)).events;
    expect(events.find((e) => e.symbol === 'ZBF.B')).toMatchObject({
      date: '2026-12-09',
      hour: 'bmo',
    });
  });

  it('duplicados reales: idéntica (PPIH), con otro año (MSS) y en días seguidos (REX)', async () => {
    const { client } = newClient();
    const events = (await client.getEarningsCalendar(RANGE)).events;
    const of = (symbol: string) => events.filter((e) => e.symbol === symbol);

    expect(of('ZPPI')).toHaveLength(1);
    // Mismo día, Q2 2026 con datos reales y Q2 2027 solo con estimaciones: gana el de más datos.
    expect(of('ZMSS')).toHaveLength(1);
    expect(of('ZMSS')[0]).toMatchObject({ fiscalYear: 2026, fiscalQuarter: 2, epsActual: 0.35 });
    // Mismos datos y mismo trimestre: gana la primera.
    expect(of('ZDUP')).toHaveLength(1);
    expect(of('ZDUP')[0]).toMatchObject({ hour: 'bmo', epsEstimate: 0.5 });
    // Dos días distintos: dos eventos.
    expect(of('ZREX').map((e) => [e.date, e.fiscalYear])).toEqual([
      ['2026-12-10', 2026],
      ['2026-12-11', 2027],
    ]);
  });

  it('descarta lo que cae fuera del rango pedido', async () => {
    // Una semana más corta: de la fixture solo quedan los días 8 al 9.
    const { client } = newClient();
    const calendar = await client.getEarningsCalendar({
      from: new Date('2026-12-08T00:00:00Z'),
      to: new Date('2026-12-09T00:00:00Z'),
    });
    expect(calendar.received).toBe(26);
    expect([...new Set(calendar.events.map((e) => e.date))]).toEqual(['2026-12-08', '2026-12-09']);
    expect(calendar.events).toHaveLength(10);
  });

  it('una lista vacía es un calendario sin eventos, sin error', async () => {
    const { client } = newClient(() => jsonResponse({ earningsCalendar: [] }));
    expect(await client.getEarningsCalendar(RANGE)).toEqual({
      events: [],
      received: 0,
      truncated: false,
    });
  });

  it('un rango sin resultados (calendar_AAPL de la fixture) también', async () => {
    const { client } = newClient(() => jsonResponse(fixture('finnhub', 'calendar_AAPL')));
    expect((await client.getEarningsCalendar(RANGE)).events).toEqual([]);
  });

  it.each([
    ['un objeto vacío', {}],
    ['otra clave', { calendar: [] }],
    ['earningsCalendar null', { earningsCalendar: null }],
    ['earningsCalendar objeto', { earningsCalendar: {} }],
    ['earningsCalendar texto', { earningsCalendar: 'x' }],
    ['una lista suelta', []],
    ['null', null],
    ['un texto', 'hola'],
    ['un número', 5],
  ])('un cuerpo que es %s: error provider', async (_what, body) => {
    const { client } = newClient(() => jsonResponse(JSON.stringify(body)));
    const error = await failureOf(() => client.getEarningsCalendar(RANGE));
    expect(error.code).toBe('provider');
    expect(error.message).toMatch(/earningsCalendar/);
    expect(error.message).toMatch(/\/calendar\/earnings/);
  });

  it('las filas mal formadas se descartan sin lanzar', async () => {
    const { client } = newClient(() =>
      jsonResponse({
        earningsCalendar: [
          null,
          5,
          'x',
          row(1, { symbol: '$$' }),
          row(2, { date: 'ayer' }),
          row(3),
        ],
      }),
    );
    const calendar = await client.getEarningsCalendar(RANGE);
    expect(calendar.received).toBe(6);
    expect(calendar.events.map((e) => e.symbol)).toEqual(['Z3']);
  });
});

describe('FinnhubClient.getEarningsCalendar: tope de 1 500 filas', () => {
  const respondWith = (count: number): Handler => {
    const rows = Array.from({ length: count }, (_, i) => row(i));
    return () => jsonResponse({ earningsCalendar: rows });
  };

  it('el tope es 1 500', () => {
    expect(FINNHUB_CALENDAR_MAX_ROWS).toBe(1500);
  });

  it.each([
    [1499, false],
    [1500, true],
    [1501, true],
  ])('con %i filas, truncated es %s', async (count, truncated) => {
    const { client } = newClient(respondWith(count));
    const calendar = await client.getEarningsCalendar(RANGE);
    expect(calendar.received).toBe(count);
    expect(calendar.truncated).toBe(truncated);
    expect(calendar.events).toHaveLength(count);
  });

  it('truncated mira las filas crudas: 1 500 con duplicados e inválidas también avisa', async () => {
    const rows = Array.from({ length: 1500 }, (_, i) =>
      i % 2 === 0 ? row(i % 20) : row(i, { date: '2027-06-01' }),
    );
    const { client } = newClient(() => jsonResponse({ earningsCalendar: rows }));
    const calendar = await client.getEarningsCalendar(RANGE);
    expect(calendar.received).toBe(1500);
    expect(calendar.truncated).toBe(true);
    expect(calendar.events).toHaveLength(10); // Z0, Z2... Z18, el mismo día
  });
});

describe('FinnhubClient.getEarningsCalendar: errores', () => {
  const failing =
    (status: number, body: unknown = {}): Handler =>
    () =>
      jsonResponse(body, { status });

  it('403: plan (por ejemplo, la opción international), no reintentable', async () => {
    const { client } = newClient(
      failing(403, { error: "You don't have access to this resource." }),
    );
    const error = await failureOf(() => client.getEarningsCalendar(RANGE));
    expect(error).toMatchObject({ code: 'plan', status: 403, retryable: false });
    expect(error.message).toMatch(/\/calendar\/earnings/);
    expect(error.message).toMatch(/plan/);
  });

  it('429: rate_limit reintentable', async () => {
    const { client } = newClient(failing(429, { error: 'API limit reached' }));
    const error = await failureOf(() => client.getEarningsCalendar(RANGE));
    expect(error).toMatchObject({ code: 'rate_limit', status: 429, retryable: true });
  });

  it('401: auth, no reintentable', async () => {
    const { client } = newClient(failing(401, { error: 'Invalid API key' }));
    const error = await failureOf(() => client.getEarningsCalendar(RANGE));
    expect(error).toMatchObject({ code: 'auth', status: 401, retryable: false });
  });

  it('5xx: provider reintentable', async () => {
    const { client } = newClient(failing(503));
    expect(await failureOf(() => client.getEarningsCalendar(RANGE))).toMatchObject({
      code: 'provider',
      retryable: true,
    });
  });

  it('un 200 con { error } es un error', async () => {
    const { client } = newClient(() => jsonResponse({ error: 'Invalid date range' }));
    expect((await failureOf(() => client.getEarningsCalendar(RANGE))).code).toBe('bad_request');
  });

  it('una respuesta que no es JSON: error provider', async () => {
    const { client } = newClient(() => new Response('<html></html>', { status: 200 }));
    expect((await failureOf(() => client.getEarningsCalendar(RANGE))).code).toBe('provider');
  });

  it('red y tiempo de espera: network reintentable', async () => {
    const down = newClient(() => {
      throw new TypeError('fetch failed');
    });
    expect(await failureOf(() => down.client.getEarningsCalendar(RANGE))).toMatchObject({
      code: 'network',
      retryable: true,
    });
    const slow = newClient(() => {
      throw Object.assign(new Error('x'), { name: 'TimeoutError' });
    });
    expect((await failureOf(() => slow.client.getEarningsCalendar(RANGE))).message).toMatch(
      /Tiempo de espera/,
    );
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
    ['un 200 con error que repite la clave', () => jsonResponse({ error: `bad ${TEST_API_KEY}` })],
    ['un 429 que repite la clave', failing(429, { error: TEST_API_KEY })],
    ['un 500 que repite la clave', failing(500, { error: TEST_API_KEY })],
  ];

  it.each(leaky)('redacta la clave en %s', async (_case, handler) => {
    const { client } = newClient(handler);
    const error = await failureOf(() => client.getEarningsCalendar(RANGE));
    const text = `${error.message} ${error.stack ?? ''} ${JSON.stringify(error)}`;
    expect(text).not.toContain(TEST_API_KEY);
    expect(text).not.toContain(encodeURIComponent(TEST_API_KEY));
  });

  it('la clave nunca va en la URL ni en los parámetros', async () => {
    const { client, calls } = newClient();
    await client.getEarningsCalendar(RANGE);
    expect(calls[0]?.url.href).not.toContain(TEST_API_KEY);
    expect(calls[0]?.url.search).not.toMatch(/token|apikey|key/i);
  });
});

describe('FinnhubClient.getEarningsCalendar: limitador compartido', () => {
  /** Responde el calendario con su forma y todo lo demás con una lista vacía. */
  const byEndpoint: Handler = (call) =>
    call.url.pathname.endsWith('/calendar/earnings')
      ? jsonResponse({ earningsCalendar: [] })
      : jsonResponse([]);

  function limitedClient(handler: Handler = byEndpoint) {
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

  it('50 peticiones mezcladas por minuto (calendario, noticias y fundamentales); la 51 espera', async () => {
    const { client, clock, calls } = limitedClient();
    const start = clock.now();
    for (let i = 0; i < 20; i++) await client.getEarningsCalendar(RANGE);
    for (let i = 0; i < 15; i++) await client.getMarketNews('general');
    for (let i = 0; i < 15; i++) await client.getNextEarnings('AAPL');
    expect(calls).toHaveLength(50);
    expect(clock.sleeps).toEqual([]);
    expect(clock.now() - start).toBe(0);

    await client.getEarningsCalendar(RANGE);
    expect(clock.now() - start).toBe(60_000);
    expect(calls).toHaveLength(51);
  });

  it('el calendario también espera si los fundamentales ya agotaron la ventana', async () => {
    const { client, clock } = limitedClient();
    const start = clock.now();
    for (let i = 0; i < 50; i++) await client.getRecommendations('AAPL');
    await client.getEarningsCalendar(RANGE);
    expect(clock.now() - start).toBe(60_000);
  });

  it('una petición rechazada por el rango no gasta cupo', async () => {
    const { client, clock, calls } = limitedClient();
    for (let i = 0; i < 100; i++) {
      await failureOf(() => client.getEarningsCalendar({ from: RANGE.to, to: RANGE.from }));
      await failureOf(() => client.getEarningsCalendar({ from: new Date('x'), to: RANGE.to }));
    }
    expect(calls).toHaveLength(0);
    for (let i = 0; i < 50; i++) await client.getEarningsCalendar(RANGE);
    expect(clock.sleeps).toEqual([]);
  });

  it('una petición fallida (429) sí cuenta', async () => {
    const { client, calls } = limitedClient(() => jsonResponse({ error: 'x' }, { status: 429 }));
    await failureOf(() => client.getEarningsCalendar(RANGE));
    expect(calls).toHaveLength(1);
  });
});

describe('getNextEarnings no cambia', () => {
  const calendar =
    (rows: unknown[]): Handler =>
    () =>
      jsonResponse({ earningsCalendar: rows });

  it('sigue pidiendo un símbolo y una ventana de 30 días desde hoy', async () => {
    const { client, calls } = newClient(calendar([]));
    expect(await client.getNextEarnings('AAPL')).toBeNull();
    expect(calls[0]?.url.href).toBe(
      'https://finnhub.io/api/v1/calendar/earnings?symbol=AAPL&from=2026-12-07&to=2027-01-06',
    );
  });

  it('sigue devolviendo un EarningsReport con SU mapeo, no el del calendario del mercado', async () => {
    const { client } = newClient(
      calendar([
        { date: '2027-01-20', epsActual: null, epsEstimate: 1, quarter: 2, year: 2027 },
        { date: '2026-12-07', epsActual: 0.9, epsEstimate: 1, quarter: 1, year: 2027 },
        // Una fila que el calendario del mercado limpiaría (símbolo, hora, año y ingreso inválidos)
        // y getNextEarnings conserva como siempre.
        {
          date: '2026-12-09',
          epsActual: null,
          epsEstimate: 1,
          hour: 'zzz',
          quarter: 4,
          revenueEstimate: -5,
          symbol: '$$',
          year: 1980,
        },
      ]),
    );
    expect(await client.getNextEarnings('AAPL')).toEqual({
      fiscalYear: 1980,
      fiscalQuarter: 4,
      reportDate: '2026-12-09',
      epsActual: null,
      epsEstimate: 1,
      revenueActual: null,
      revenueEstimate: -5,
    });
  });

  it('con la fixture de AAPL sigue devolviendo null, y no toca getEarningsHistory', async () => {
    const { client } = newClient((call) =>
      call.url.pathname.endsWith('/calendar/earnings')
        ? jsonResponse(fixture('finnhub', 'calendar_AAPL'))
        : jsonResponse(fixture('finnhub', 'earnings_AAPL')),
    );
    expect(await client.getNextEarnings('AAPL')).toBeNull();
    const history = await client.getEarningsHistory('AAPL');
    expect(history).toHaveLength(4);
    expect(history[0]).toMatchObject({ fiscalYear: 2026, fiscalQuarter: 4, epsActual: 2.1 });
  });

  it('el calendario del mercado y getNextEarnings conviven en el mismo cliente', async () => {
    const { client, calls } = newClient();
    await client.getNextEarnings('AAPL');
    await client.getEarningsCalendar(RANGE);
    expect(calls[0]?.param('symbol')).toBe('AAPL');
    expect(calls[1]?.param('symbol')).toBeUndefined();
  });
});
