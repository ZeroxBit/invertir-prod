import { describe, expect, it } from 'vitest';

import type { EarningsReport } from '@invertir/shared';

import {
  FINNHUB_CALENDAR_WINDOW_DAYS,
  FinnhubClient,
  FundamentalsError,
  RequestLimiter,
  alignEarningsToQuarters,
} from '../src';
import {
  TEST_API_KEY,
  createFakeClock,
  createFetchStub,
  failureOf,
  fixture,
  jsonResponse,
  normalizeFixture,
} from './helpers';

type Handler = Parameters<typeof createFetchStub>[0];

/** Responde con las fixtures reales de Finnhub según el endpoint y el símbolo. */
const fixtureRouter: Handler = (call) => {
  const symbol = call.param('symbol') as string;
  const endpoint = call.url.pathname.split('/').slice(-1)[0] as string;
  const names: Record<string, string> = {
    profile2: 'profile2',
    metric: 'metric',
    earnings: call.url.pathname.includes('calendar') ? 'calendar' : 'earnings',
    recommendation: 'recommendation',
  };
  return jsonResponse(fixture('finnhub', `${names[endpoint]}_${symbol}`));
};

function newClient(handler: Handler = fixtureRouter, start = '2026-12-07T10:00:00Z') {
  const clock = createFakeClock(start);
  const stub = createFetchStub(handler);
  const client = new FinnhubClient({ apiKey: TEST_API_KEY, fetch: stub.fetch, now: clock.now });
  return { client, clock, ...stub };
}

describe('FinnhubClient: configuración', () => {
  it('exige una clave', () => {
    expect(() => new FinnhubClient({ apiKey: '' })).toThrow(FundamentalsError);
    expect(() => new FinnhubClient({ apiKey: '  ' })).toThrow(/apiKey/);
  });

  it('envía la clave solo en la cabecera X-Finnhub-Token, nunca en la URL', async () => {
    const { client, calls } = newClient();
    await client.getProfile('AAPL');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers.get('x-finnhub-token')).toBe(TEST_API_KEY);
    expect(calls[0]?.url.href).not.toContain(TEST_API_KEY);
    expect(calls[0]?.url.href).toBe('https://finnhub.io/api/v1/stock/profile2?symbol=AAPL');
    expect(calls[0]?.signal).toBeDefined();
  });

  it('no sale la clave al serializar el cliente', () => {
    const { client } = newClient();
    expect(JSON.stringify(client)).not.toContain(TEST_API_KEY);
    expect(JSON.stringify(Object.entries(client))).not.toContain(TEST_API_KEY);
  });

  it('rechaza símbolos inválidos sin llamar a la red', async () => {
    const { client, calls } = newClient();
    for (const bad of ['', '../x', 'A B', 'AAPL;DROP', 'x'.repeat(30)]) {
      expect((await failureOf(() => client.getProfile(bad))).code).toBe('bad_request');
    }
    expect(calls).toHaveLength(0);
  });

  it('acepta símbolos con clase (BRK.B) y normaliza mayúsculas', async () => {
    const { client, calls } = newClient(() => jsonResponse({}));
    await client.getProfile('brk.b');
    expect(calls[0]?.param('symbol')).toBe('BRK.B');
  });
});

describe('FinnhubClient.getProfile', () => {
  it('convierte la capitalización y las acciones de millones a unidades', async () => {
    const { client } = newClient();
    const profile = await client.getProfile('AAPL');
    expect(profile).toEqual({
      name: 'Apple Inc.',
      industry: 'Technology',
      website: 'https://www.apple.com/',
      ipoDate: '1980-12-12',
      sharesOutstanding: 14_594_180_000,
      marketCap: 5_026_245_752_490,
      currency: 'USD',
      exchange: 'NASDAQ NMS - GLOBAL MARKET',
      country: 'US',
    });
  });

  it('RIVN', async () => {
    const { client } = newClient();
    const profile = await client.getProfile('RIVN');
    expect(profile?.name).toBe('Rivian Automotive, Inc.');
    expect(profile?.industry).toBe('Automobiles');
    expect(profile?.sharesOutstanding).toBe(1_459_610_000);
    expect(profile?.marketCap).toBe(18_019_366_936);
  });

  it('una empresa que Finnhub no conoce (responde {}) es null', async () => {
    const { client } = newClient(() => jsonResponse({}));
    expect(await client.getProfile('ZZZZ')).toBeNull();
  });
});

describe('FinnhubClient.getMetrics', () => {
  it('convierte capitalización (millones) y rendimiento por dividendo (porcentaje a fracción)', async () => {
    const { client, calls } = newClient();
    const metrics = await client.getMetrics('AAPL');
    expect(calls[0]?.param('metric')).toBe('all');
    expect(metrics?.beta).toBeCloseTo(1.0963848, 7);
    expect(metrics?.marketCap).toBe(5_026_246_000_000);
    expect(metrics?.dividendYield).toBeCloseTo(0.0050534, 7);
    expect(metrics?.week52High).toBe(360.83);
    expect(metrics?.sharesOutstanding).toBeUndefined();
  });

  it('conserva todas las métricas numéricas con sus unidades originales en raw', async () => {
    const { client } = newClient();
    const metrics = await client.getMetrics('AAPL');
    expect(metrics?.raw.epsTTM).toBeCloseTo(8.9745, 4);
    expect(metrics?.raw.grossMarginTTM).toBe(48.79); // porcentaje, tal cual
    expect(metrics?.raw.roeTTM).toBe(127.61);
    expect(metrics?.raw.marketCapitalization).toBe(5_026_246); // millones, tal cual
    expect(metrics?.raw['totalDebt/totalEquityQuarterly']).toBe(0.7147);
    expect(metrics?.raw['52WeekHighDate']).toBeUndefined(); // no numérica
  });

  it('las métricas ausentes no aparecen (RIVN no tiene dividendo)', async () => {
    const { client } = newClient();
    const metrics = await client.getMetrics('RIVN');
    expect(metrics?.dividendYield).toBeUndefined();
    expect(metrics?.raw.peTTM).toBeUndefined();
  });

  it('sin métricas es null', async () => {
    const { client } = newClient(() => jsonResponse({ metric: {}, series: {} }));
    expect(await client.getMetrics('ZZZZ')).toBeNull();
  });
});

describe('FinnhubClient.getEarningsHistory', () => {
  it('devuelve los trimestres del más reciente al más antiguo', async () => {
    const { client } = newClient();
    const history = await client.getEarningsHistory('AAPL');
    expect(history).toHaveLength(4);
    expect(history[0]).toEqual({
      fiscalYear: 2026,
      fiscalQuarter: 4,
      periodEnd: '2026-09-30',
      epsActual: 2.1,
      epsEstimate: 2.0263,
      revenueActual: null,
      revenueEstimate: null,
    });
    expect(history.map((h) => [h.fiscalYear, h.fiscalQuarter])).toEqual([
      [2026, 4],
      [2026, 3],
      [2026, 2],
      [2026, 1],
    ]);
  });

  it('ignora las filas mal formadas', async () => {
    const { client } = newClient(() =>
      jsonResponse([
        { year: 2026, quarter: 9, actual: 1 },
        { year: 'x' },
        null,
        { year: 2026, quarter: 2, actual: 3 },
      ]),
    );
    const history = await client.getEarningsHistory('AAPL');
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      fiscalYear: 2026,
      fiscalQuarter: 2,
      epsActual: 3,
      epsEstimate: null,
    });
  });
});

describe('FinnhubClient.getNextEarnings', () => {
  const calendar =
    (rows: unknown[]): Handler =>
    () =>
      jsonResponse({ earningsCalendar: rows });

  it('pide una ventana de 30 días (el máximo del plan gratuito) desde hoy', async () => {
    const { client, calls } = newClient();
    expect(await client.getNextEarnings('AAPL')).toBeNull();
    expect(FINNHUB_CALENDAR_WINDOW_DAYS).toBe(30);
    expect(calls[0]?.url.pathname).toBe('/api/v1/calendar/earnings');
    expect(calls[0]?.param('from')).toBe('2026-12-07');
    expect(calls[0]?.param('to')).toBe('2027-01-06');
    expect(calls[0]?.param('symbol')).toBe('AAPL');
  });

  it('devuelve el próximo resultado con su estimación y sin BPA real', async () => {
    const { client } = newClient(
      calendar([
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
      ]),
    );
    expect(await client.getNextEarnings('AAPL')).toEqual({
      fiscalYear: 2027,
      fiscalQuarter: 1,
      reportDate: '2027-01-29',
      epsActual: null,
      epsEstimate: 2.65,
      revenueActual: null,
      revenueEstimate: 140_000_000_000,
    });
  });

  it('elige la fecha más cercana e ignora los que ya presentaron resultados', async () => {
    const { client } = newClient(
      calendar([
        { date: '2027-01-20', epsActual: null, epsEstimate: 1, quarter: 2, year: 2027 },
        { date: '2026-12-07', epsActual: 0.9, epsEstimate: 1, quarter: 1, year: 2027 },
        { date: '2026-12-15', epsActual: null, epsEstimate: 2, quarter: 4, year: 2026 },
      ]),
    );
    const next = await client.getNextEarnings('AAPL');
    expect(next?.reportDate).toBe('2026-12-15');
    expect(next?.fiscalQuarter).toBe(4);
  });

  it('la ventana arranca del reloj inyectado', async () => {
    const { client, calls } = newClient(calendar([]), '2026-12-20T23:30:00Z');
    await client.getNextEarnings('RIVN');
    expect(calls[0]?.param('from')).toBe('2026-12-20');
    expect(calls[0]?.param('to')).toBe('2027-01-19');
  });
});

describe('FinnhubClient.getRecommendations', () => {
  it('devuelve los meses del más reciente al más antiguo', async () => {
    const { client } = newClient();
    const trends = await client.getRecommendations('AAPL');
    expect(trends).toHaveLength(4);
    expect(trends[0]).toEqual({
      period: '2026-12-01',
      strongBuy: 12,
      buy: 21,
      hold: 13,
      sell: 3,
      strongSell: 2,
    });
    expect(trends.map((t) => t.period)).toEqual([
      '2026-12-01',
      '2026-11-01',
      '2026-10-01',
      '2026-09-01',
    ]);
  });
});

describe('FinnhubClient: límite de velocidad', () => {
  it('como mucho 50 peticiones por minuto: la 51 espera a que se libere la ventana', async () => {
    const clock = createFakeClock('2026-12-07T10:00:00Z');
    const stub = createFetchStub(() => jsonResponse({}));
    const client = new FinnhubClient({
      apiKey: TEST_API_KEY,
      fetch: stub.fetch,
      // El limitador por defecto usa el reloj y la espera reales: se inyectan los falsos.
      limiter: new RequestLimiter({
        maxRequests: 50,
        windowMs: 60_000,
        now: clock.now,
        sleep: clock.sleep,
      }),
      now: clock.now,
    });
    const start = clock.now();
    for (let i = 0; i < 50; i++) await client.getProfile('AAPL');
    expect(clock.sleeps).toEqual([]);
    expect(clock.now() - start).toBe(0);
    await client.getProfile('AAPL');
    expect(clock.now() - start).toBe(60_000);
    expect(stub.calls).toHaveLength(51);
  });

  it('el limitador por defecto es de 50 por minuto', async () => {
    const stub = createFetchStub(() => jsonResponse({}));
    const client = new FinnhubClient({ apiKey: TEST_API_KEY, fetch: stub.fetch });
    // Con el reloj real, 50 peticiones seguidas no esperan.
    const started = Date.now();
    for (let i = 0; i < 50; i++) await client.getProfile('AAPL');
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe('FinnhubClient: errores', () => {
  const failing =
    (status: number, body: unknown = {}): Handler =>
    () =>
      jsonResponse(body, { status });

  it('401: clave inválida (auth, no reintentable)', async () => {
    const { client } = newClient(failing(401, { error: 'Invalid API key' }));
    const error = await failureOf(() => client.getProfile('AAPL'));
    expect(error.code).toBe('auth');
    expect(error.retryable).toBe(false);
    expect(error.status).toBe(401);
  });

  it('403: el plan no incluye el dato', async () => {
    const { client } = newClient(
      failing(403, { error: "You don't have access to this resource." }),
    );
    const error = await failureOf(() => client.getMetrics('AAPL'));
    expect(error.code).toBe('plan');
    expect(error.message).toMatch(/plan/);
  });

  it('429: rate_limit reintentable', async () => {
    const { client } = newClient(failing(429, { error: 'API limit reached' }));
    const error = await failureOf(() => client.getProfile('AAPL'));
    expect(error.code).toBe('rate_limit');
    expect(error.retryable).toBe(true);
  });

  it('5xx: error del proveedor reintentable', async () => {
    const { client } = newClient(failing(502));
    const error = await failureOf(() => client.getProfile('AAPL'));
    expect(error.code).toBe('provider');
    expect(error.retryable).toBe(true);
  });

  it('un 200 con { error } también es un error', async () => {
    const { client } = newClient(() => jsonResponse({ error: 'Symbol not supported' }));
    const error = await failureOf(() => client.getProfile('AAPL'));
    expect(error.code).toBe('bad_request');
  });

  it('una respuesta que no es JSON es un error del proveedor', async () => {
    const { client } = newClient(() => new Response('<html></html>', { status: 200 }));
    expect((await failureOf(() => client.getProfile('AAPL'))).code).toBe('provider');
  });

  it('red y tiempo de espera', async () => {
    const down = newClient(() => {
      throw new TypeError('fetch failed');
    });
    const error = await failureOf(() => down.client.getProfile('AAPL'));
    expect(error).toMatchObject({ code: 'network', retryable: true });
    const slow = newClient(() => {
      throw Object.assign(new Error('x'), { name: 'TimeoutError' });
    });
    expect((await failureOf(() => slow.client.getProfile('AAPL'))).message).toMatch(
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
    ['un 500 que repite la clave', failing(500, { error: TEST_API_KEY })],
  ];

  it.each(leaky)('redacta la clave en %s', async (_name, handler) => {
    const { client } = newClient(handler);
    const error = await failureOf(() => client.getProfile('AAPL'));
    const text = `${error.message} ${error.stack ?? ''} ${JSON.stringify(error)}`;
    expect(text).not.toContain(TEST_API_KEY);
    expect(text).not.toContain(encodeURIComponent(TEST_API_KEY));
  });
});

describe('alignEarningsToQuarters', () => {
  const aaplQuarters = normalizeFixture('AAPL').quarter;
  const finnhubAapl = fixture<
    { actual: number; estimate: number; period: string; quarter: number; year: number }[]
  >('finnhub', 'earnings_AAPL');
  const reports: EarningsReport[] = finnhubAapl.map((r) => ({
    fiscalYear: r.year,
    fiscalQuarter: r.quarter,
    periodEnd: r.period,
    epsActual: r.actual,
    epsEstimate: r.estimate,
    revenueActual: null,
    revenueEstimate: null,
  }));

  it('empareja por año y trimestre fiscales y corrige la fecha de cierre redondeada', () => {
    const aligned = alignEarningsToQuarters(reports, aaplQuarters);
    // Finnhub: 2026-09-30; cierre fiscal real: 2026-09-26.
    expect(aligned.map((r) => r.periodEnd)).toEqual([
      '2026-09-26',
      '2026-06-27',
      '2026-03-28',
      '2025-12-27',
    ]);
    expect(aligned[0]).toMatchObject({ fiscalYear: 2026, fiscalQuarter: 4, epsActual: 2.1 });
  });

  it('completa los ingresos reales con los de la SEC', () => {
    const aligned = alignEarningsToQuarters(reports, aaplQuarters);
    expect(aligned[0]?.revenueActual).toBe(114_477_000_000);
    expect(aligned[3]?.revenueActual).toBe(143_756_000_000);
    const without = alignEarningsToQuarters(reports, aaplQuarters, { fillRevenue: false });
    expect(without[0]?.revenueActual).toBeNull();
  });

  it('el BPA real de Finnhub concuerda con el BPA diluido que calculamos del T4', () => {
    const aligned = alignEarningsToQuarters(reports, aaplQuarters);
    const q4 = aaplQuarters.find((q) => q.periodEnd === aligned[0]?.periodEnd);
    expect(
      Math.abs((q4?.income.epsDiluted as number) - (aligned[0]?.epsActual as number)),
    ).toBeLessThan(0.01);
  });

  it('si la etiqueta no coincide, empareja por la fecha más cercana (menos de 10 días)', () => {
    const shifted: EarningsReport[] = [
      { ...(reports[0] as EarningsReport), fiscalYear: 2027, fiscalQuarter: 1 },
      {
        ...(reports[1] as EarningsReport),
        fiscalYear: 2027,
        fiscalQuarter: 2,
        periodEnd: '2026-01-31',
      },
    ];
    const aligned = alignEarningsToQuarters(shifted, aaplQuarters);
    expect(aligned[0]?.periodEnd).toBe('2026-09-26');
    // 2026-01-31 queda a más de 10 días de cualquier cierre: sin cambios.
    expect(aligned[1]?.periodEnd).toBe('2026-01-31');
    expect(aligned[1]?.revenueActual).toBeNull();
  });

  it('RIVN: los trimestres de calendario ya coinciden', () => {
    const rivn = normalizeFixture('RIVN').quarter;
    const finnhub = fixture<{ period: string; quarter: number; year: number; actual: number }[]>(
      'finnhub',
      'earnings_RIVN',
    );
    const aligned = alignEarningsToQuarters(
      finnhub.map((r) => ({
        fiscalYear: r.year,
        fiscalQuarter: r.quarter,
        periodEnd: r.period,
        epsActual: r.actual,
        epsEstimate: null,
        revenueActual: null,
        revenueEstimate: null,
      })),
      rivn,
    );
    expect(aligned.map((r) => r.periodEnd)).toEqual([
      '2026-09-30',
      '2026-06-30',
      '2026-03-31',
      '2025-12-31',
    ]);
    expect(aligned.every((r) => typeof r.revenueActual === 'number')).toBe(true);
  });
});
