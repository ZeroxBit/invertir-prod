import { describe, expect, it } from 'vitest';

import { FundamentalsError, SecClient } from '../src';
import {
  TEST_USER_AGENT,
  createFakeClock,
  createFetchStub,
  failureOf,
  fixture,
  jsonResponse,
  secFacts,
} from './helpers';

function newClient(
  handler: Parameters<typeof createFetchStub>[0],
  options: { start?: string; minIntervalMs?: number; maxRetries?: number } = {},
) {
  const clock = createFakeClock(options.start ?? '2026-12-07T10:00:00Z');
  const stub = createFetchStub(handler);
  const client = new SecClient({
    userAgent: TEST_USER_AGENT,
    fetch: stub.fetch,
    now: clock.now,
    sleep: clock.sleep,
    ...(options.minIntervalMs !== undefined ? { minIntervalMs: options.minIntervalMs } : {}),
    ...(options.maxRetries !== undefined ? { maxRetries: options.maxRetries } : {}),
  });
  return { client, clock, ...stub };
}

describe('SecClient: configuración', () => {
  it('exige el User-Agent con un mensaje que dice qué poner', () => {
    for (const userAgent of ['', '   ', undefined as unknown as string]) {
      let error: unknown;
      try {
        new SecClient({ userAgent });
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(FundamentalsError);
      const { code, message, retryable } = error as FundamentalsError;
      expect(code).toBe('config');
      expect(retryable).toBe(false);
      expect(message).toContain('SEC_USER_AGENT');
      expect(message).toMatch(/nombre/);
      expect(message).toMatch(/correo/);
    }
  });

  it('envía el User-Agent en cada petición', async () => {
    const { client, calls } = newClient(() => jsonResponse(secFacts('AAPL')));
    await client.getCompanyFacts(320193);
    await client.getSubmissions('0000320193');
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call.headers.get('user-agent')).toBe(TEST_USER_AGENT);
      expect(call.headers.get('accept')).toBe('application/json');
      expect(call.signal).toBeDefined();
    }
  });

  it('pide las URL de la SEC con el CIK de 10 dígitos', async () => {
    const { client, calls } = newClient(() => jsonResponse({ facts: {}, name: 'X' }));
    await client.getCompanyFacts(320193);
    await client.getSubmissions('1067983');
    expect(calls[0]?.url.href).toBe(
      'https://data.sec.gov/api/xbrl/companyfacts/CIK0000320193.json',
    );
    expect(calls[1]?.url.href).toBe('https://data.sec.gov/submissions/CIK0001067983.json');
  });

  it('un CIK inválido es "sin datos" y no llama a la red', async () => {
    const { client, calls } = newClient(() => jsonResponse({}));
    expect(await client.getCompanyFacts('../../x')).toBeNull();
    expect(await client.getSubmissions('abc')).toBeNull();
    expect(calls).toHaveLength(0);
  });
});

describe('SecClient: límite de velocidad', () => {
  it('como mucho 5 peticiones por segundo (200 ms entre peticiones)', async () => {
    const { client, clock } = newClient(() => jsonResponse({ facts: {} }));
    const start = clock.now();
    const times: number[] = [];
    for (let i = 0; i < 6; i++) {
      await client.getCompanyFacts(320193);
      times.push(clock.now() - start);
    }
    expect(times).toEqual([0, 200, 400, 600, 800, 1000]);
  });

  it('respeta un intervalo mínimo distinto', async () => {
    const { client, clock } = newClient(() => jsonResponse({ facts: {} }), { minIntervalMs: 500 });
    await client.getCompanyFacts(1);
    await client.getCompanyFacts(1);
    expect(clock.sleeps).toEqual([500]);
  });
});

describe('SecClient: errores y reintentos', () => {
  it('404 es "sin datos" (null), no un error', async () => {
    const { client, calls } = newClient(() => new Response('Not Found', { status: 404 }));
    expect(await client.getCompanyFacts(999)).toBeNull();
    expect(await client.getSubmissions(999)).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it('reintenta tras un 429 esperando lo que pide Retry-After', async () => {
    let attempts = 0;
    const { client, clock } = newClient(() => {
      attempts++;
      return attempts === 1
        ? new Response('', { status: 429, headers: { 'retry-after': '7' } })
        : jsonResponse({ facts: {} });
    });
    const result = await client.getCompanyFacts(320193);
    expect(result).toEqual({ facts: {} });
    expect(attempts).toBe(2);
    expect(clock.sleeps).toContain(7_000);
  });

  it('reintenta los 5xx con espera creciente y acaba con un error reintentable', async () => {
    const { client, calls, clock } = newClient(() => new Response('boom', { status: 503 }), {
      maxRetries: 2,
    });
    const error = await failureOf(() => client.getSubmissions(320193));
    expect(calls).toHaveLength(3);
    expect(error.code).toBe('provider');
    expect(error.status).toBe(503);
    expect(error.retryable).toBe(true);
    // Esperas de backoff de 1 s y 2 s (además de las de 200 ms del límite de velocidad).
    expect(clock.sleeps.filter((ms) => ms >= 1_000)).toEqual([1_000, 2_000]);
  });

  it('un 429 que no se resuelve es rate_limit reintentable', async () => {
    const { client } = newClient(() => new Response('', { status: 429 }), { maxRetries: 1 });
    const error = await failureOf(() => client.getCompanyFacts(320193));
    expect(error.code).toBe('rate_limit');
    expect(error.retryable).toBe(true);
  });

  it('un 403 (User-Agent no aceptado) es auth, no se reintenta y no revela el User-Agent', async () => {
    const { client, calls } = newClient(
      () => new Response(`Undeclared Automated Tool ${TEST_USER_AGENT}`, { status: 403 }),
    );
    const error = await failureOf(() => client.getCompanyFacts(320193));
    expect(calls).toHaveLength(1);
    expect(error.code).toBe('auth');
    expect(error.retryable).toBe(false);
    expect(error.message).toContain('SEC_USER_AGENT');
    expect(error.message).not.toContain(TEST_USER_AGENT);
  });

  it('una respuesta que no es JSON o con otra forma es un error del proveedor', async () => {
    const html = newClient(() => new Response('<html>mantenimiento</html>', { status: 200 }));
    expect((await failureOf(() => html.client.getCompanyFacts(1))).code).toBe('provider');
    const odd = newClient(() => jsonResponse({ otra: 'cosa' }));
    expect((await failureOf(() => odd.client.getCompanyFacts(1))).code).toBe('provider');
    const list = newClient(() => jsonResponse([1, 2]));
    expect((await failureOf(() => list.client.getSubmissions(1))).code).toBe('provider');
  });

  it('un fallo de red es un error network reintentable', async () => {
    const { client } = newClient(() => {
      throw new TypeError('fetch failed');
    });
    const error = await failureOf(() => client.getCompanyFacts(320193));
    expect(error.code).toBe('network');
    expect(error.retryable).toBe(true);
  });

  it('un tiempo de espera agotado es un error network', async () => {
    const { client } = newClient(() => {
      throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    });
    const error = await failureOf(() => client.getSubmissions(320193));
    expect(error.code).toBe('network');
    expect(error.message).toMatch(/Tiempo de espera/);
  });
});

describe('SecClient: el User-Agent (un correo personal) nunca se filtra', () => {
  const leaky = [
    [
      'un fallo de red que repite el User-Agent',
      () => {
        throw new TypeError(`fallo con ${TEST_USER_AGENT}`);
      },
    ],
    ['un 500', () => new Response(`error ${TEST_USER_AGENT}`, { status: 500 })],
    ['un 429', () => new Response(TEST_USER_AGENT, { status: 429 })],
    ['un 403', () => new Response(TEST_USER_AGENT, { status: 403 })],
    ['un 400', () => new Response(TEST_USER_AGENT, { status: 400 })],
    ['una respuesta que no es JSON', () => new Response(TEST_USER_AGENT, { status: 200 })],
  ] as const;

  it.each(leaky)('no aparece en el error de %s', async (_name, respond) => {
    const { client } = newClient(respond, { maxRetries: 1 });
    const error = await failureOf(() => client.getCompanyFacts(320193));
    const text = `${error.message} ${error.stack ?? ''} ${JSON.stringify(error)} ${String(error.name)}`;
    expect(text).not.toContain(TEST_USER_AGENT);
    expect(text).not.toContain('persona.prueba');
  });

  it('no sale al serializar o mostrar el cliente', async () => {
    const { client } = newClient(() => jsonResponse({ facts: {} }));
    await client.getCompanyFacts(320193);
    expect(JSON.stringify(client)).not.toContain('persona.prueba');
    expect(JSON.stringify(Object.entries(client))).not.toContain('persona.prueba');
    expect(String(client)).not.toContain('persona.prueba');
  });

  it('no aparece en los registros de consola', async () => {
    const logged: string[] = [];
    const original = { log: console.log, warn: console.warn, error: console.error };
    console.log =
      console.warn =
      console.error =
        (...args: unknown[]) => {
          logged.push(args.map(String).join(' '));
        };
    try {
      const { client } = newClient(() => new Response('', { status: 500 }), { maxRetries: 1 });
      await failureOf(() => client.getCompanyFacts(320193));
    } finally {
      Object.assign(console, original);
    }
    expect(logged.join('\n')).not.toContain('persona.prueba');
  });
});

describe('SecClient.getTickerMap', () => {
  const tickers = fixture('sec', 'company_tickers');

  it('descarga el archivo de tickers y resuelve símbolos', async () => {
    const { client, calls } = newClient(() => jsonResponse(tickers));
    const map = await client.getTickerMap();
    expect(calls[0]?.url.href).toBe('https://www.sec.gov/files/company_tickers.json');
    expect(map.cikFor('BRK.B')).toBe('0001067983');
    expect(map.cikFor('AAPL')).toBe('0000320193');
  });

  it('lo guarda 24 horas y lo vuelve a pedir después', async () => {
    const { client, clock, calls } = newClient(() => jsonResponse(tickers));
    await client.getTickerMap();
    await client.getTickerMap();
    clock.advance(23 * 3_600_000);
    await client.getTickerMap();
    expect(calls).toHaveLength(1);
    clock.advance(2 * 3_600_000);
    await client.getTickerMap();
    expect(calls).toHaveLength(2);
  });

  it('agrupa las peticiones simultáneas en una sola descarga', async () => {
    const { client, calls } = newClient(() => jsonResponse(tickers));
    const [a, b, c] = await Promise.all([
      client.getTickerMap(),
      client.getTickerMap(),
      client.getTickerMap(),
    ]);
    expect(calls).toHaveLength(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it('si falla la renovación y hay copia anterior, la devuelve', async () => {
    let fail = false;
    const { client, clock } = newClient(() =>
      fail ? new Response('', { status: 500 }) : jsonResponse(tickers),
    );
    const first = await client.getTickerMap();
    clock.advance(25 * 3_600_000);
    fail = true;
    expect(await client.getTickerMap()).toBe(first);
  });

  it('si falla y no hay copia, el error sale', async () => {
    const { client } = newClient(() => new Response('', { status: 500 }), { maxRetries: 0 });
    expect((await failureOf(() => client.getTickerMap())).code).toBe('provider');
  });

  it('un archivo vacío es un error del proveedor', async () => {
    const { client } = newClient(() => jsonResponse({}));
    expect((await failureOf(() => client.getTickerMap())).code).toBe('provider');
  });
});

describe('SecClient.getCompanyData', () => {
  function router() {
    const tickers = fixture('sec', 'company_tickers');
    return createFetchStub((call) => {
      const path = call.url.pathname;
      if (path.endsWith('company_tickers.json')) return jsonResponse(tickers);
      if (path.endsWith('CIK0000320193.json')) {
        return jsonResponse(
          path.includes('submissions') ? fixture('sec', 'submissions_AAPL') : secFacts('AAPL'),
        );
      }
      if (path.endsWith('CIK0002115436.json')) {
        return path.includes('submissions')
          ? jsonResponse({ cik: '0002115436', name: 'ExxonMobil Holdings Corporation' })
          : jsonResponse(secFacts('XOM'));
      }
      if (path.endsWith('CIK0000034088.json')) return jsonResponse(secFacts('XOM_anterior'));
      return new Response('', { status: 404 });
    });
  }

  function clientWith(stub: ReturnType<typeof router>) {
    const clock = createFakeClock('2026-12-07T10:00:00Z');
    return new SecClient({
      userAgent: TEST_USER_AGENT,
      fetch: stub.fetch,
      now: clock.now,
      sleep: clock.sleep,
    });
  }

  it('baja los hechos y la ficha de la empresa', async () => {
    const stub = router();
    const data = await clientWith(stub).getCompanyData('AAPL');
    expect(data?.cik).toBe('0000320193');
    expect(data?.symbol).toBe('AAPL');
    expect(data?.facts).toHaveLength(1);
    expect(data?.submissions?.name).toBe('Apple Inc.');
  });

  it('baja también los hechos de los CIK predecesores (XOM)', async () => {
    const stub = router();
    const data = await clientWith(stub).getCompanyData('XOM');
    expect(data?.cik).toBe('0002115436');
    expect(data?.facts).toHaveLength(2);
    const urls = stub.calls.map((call) => call.url.pathname);
    expect(urls).toContain('/api/xbrl/companyfacts/CIK0002115436.json');
    expect(urls).toContain('/api/xbrl/companyfacts/CIK0000034088.json');
  });

  it('un símbolo que la SEC no conoce es null', async () => {
    expect(await clientWith(router()).getCompanyData('NOEXISTE')).toBeNull();
  });
});
