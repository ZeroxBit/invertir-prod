import { describe, expect, it, vi } from 'vitest';

import { createWorld, marketError } from '../../../test/helpers/world';
import { QuotesPollHandler } from './quotes-poll.handler';

const TRACKED = ['AAPL', 'SPY', 'EUR/USD', 'BTC/USD', 'CSPX.L', 'IWDA.L', 'SXR8.DE'];
/** QUOTE_POLL_INTERVAL_SECONDS de los tests (el valor por defecto con un proveedor real). */
const STALE_AFTER_SECONDS = 900;

async function setup(tracked: string[] = TRACKED, start?: Date) {
  const world = await createWorld(tracked, start);
  const handler = new QuotesPollHandler({
    ...world.context,
    provider: world.provider,
    instruments: world.instruments,
    quotes: world.quotes,
    sink: world.sink,
    getStaleAfterSeconds: () => STALE_AFTER_SECONDS,
  });
  return { world, handler };
}

describe('QuotesPollHandler', () => {
  it('en sesión pide en UNA llamada acciones, ETF de EE.UU., divisas y cripto', async () => {
    const { world, handler } = await setup();

    const summary = await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'SPY', 'EUR/USD', 'BTC/USD']]);
    expect(world.sink.symbols).toEqual(['AAPL', 'SPY', 'EUR/USD', 'BTC/USD']);
    expect(summary).toMatchObject({ symbols: 4, rows: 4, failures: 0 });
  });

  it('los ETF irlandeses NUNCA entran en el sondeo, ni siquiera siendo seguidos', async () => {
    const { world, handler } = await setup();

    await handler.run();

    const requested = world.provider.calls.getQuotes.flat();
    for (const irish of ['CSPX.L', 'IWDA.L', 'SXR8.DE']) {
      expect(requested).not.toContain(irish);
      expect(world.sink.symbols).not.toContain(irish);
    }
  });

  it('si solo se siguen ETF irlandeses no llama al proveedor', async () => {
    const { world, handler } = await setup(['CSPX.L', 'VUAA.L']);

    const summary = await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([]);
    expect(summary.symbols).toBe(0);
  });

  it('el fin de semana, sin ninguna cotización guardada, pide UNA vez la del último cierre y después solo la cripto', async () => {
    const { world, handler } = await setup(TRACKED, new Date('2026-11-28T16:00:00Z'));

    await handler.run();
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([
      ['AAPL', 'SPY', 'EUR/USD', 'BTC/USD'],
      ['BTC/USD'],
    ]);
  });

  it('antes de la apertura de EE.UU. consulta divisas y cripto; las acciones sin cotización, solo la pasada del cierre', async () => {
    // lunes 12:00 UTC = 7:00 en Nueva York
    const { world, handler } = await setup(TRACKED, new Date('2026-11-30T12:00:00Z'));

    await handler.run();
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([
      ['AAPL', 'SPY', 'EUR/USD', 'BTC/USD'],
      ['EUR/USD', 'BTC/USD'],
    ]);
  });

  it('con el mercado cerrado y sin cripto, sin cotizaciones guardadas, hace una pasada y después no llama', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD'], new Date('2026-11-28T16:00:00Z'));

    const first = await handler.run();
    const second = await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'EUR/USD']]);
    expect(first).toMatchObject({
      symbols: 2,
      rows: 2,
      detail: 'pasada final tras el cierre de 2 símbolo(s)',
    });
    expect(second).toMatchObject({ symbols: 0, rows: 0, detail: 'ningún mercado abierto' });
  });

  it('las divisas con cotización guardada del viernes no hacen pasada el fin de semana', async () => {
    const { world, handler } = await setup(['EUR/USD'], new Date('2026-11-27T12:00:00Z'));
    await handler.run(); // viernes, mercado abierto: queda guardada
    world.provider.calls.getQuotes.length = 0;

    world.setNow(new Date('2026-11-28T16:00:00Z'));
    const summary = await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([]);
    expect(summary.detail).toBe('ningún mercado abierto');
  });

  it('respeta el cambio de hora: a las 13:30 UTC de un lunes de marzo (EDT) ya hay sesión', async () => {
    const { world, handler } = await setup(['AAPL'], new Date('2026-03-09T13:30:00Z'));

    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
  });

  it('no sigue a los instrumentos desactivados ni a los no seguidos', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    world.instruments.rows.get('MSFT')!.isActive = false;
    world.instruments.rows.get('NVDA')!.isTracked = false;

    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
  });

  it('avisa si el proveedor no devuelve alguna cotización', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT']);
    world.provider.getQuotes = async (symbols) => {
      world.provider.calls.getQuotes.push(symbols);
      return (await world.provider['inner'].getQuotes(symbols)).filter((q) => q.symbol === 'AAPL');
    };

    const summary = await handler.run();

    expect(summary).toMatchObject({ symbols: 2, rows: 1, failures: 1 });
    expect(world.logger.text('warn')).toContain('no devolvió 1 de 2 cotizaciones (MSFT)');
  });

  it('un error del proveedor se propaga para que BullMQ lo trate', async () => {
    const { world, handler } = await setup(['AAPL']);
    world.provider.quotesError = marketError('rate_limit');

    await expect(handler.run()).rejects.toMatchObject({ code: 'rate_limit' });
    expect(world.sink.written).toEqual([]);
  });
});

describe('QuotesPollHandler: pasada final tras el cierre', () => {
  // Lunes 2026-11-30 (EST): el cierre es a las 21:00 UTC.
  const LAST_POLL = new Date('2026-11-30T20:59:50Z');
  const AFTER_CLOSE = new Date('2026-11-30T21:00:10Z');
  const EQUITIES = ['AAPL', 'SPY'];

  /** Un sondeo normal en el último minuto de la sesión, que deja guardada la cotización. */
  async function afterLastSessionPoll(tracked: string[] = EQUITIES, start = LAST_POLL) {
    const context = await setup(tracked, start);
    await context.handler.run();
    context.world.provider.calls.getQuotes.length = 0;
    return context;
  }

  it('hace UNA pasada de las acciones y ETF seguidos al cerrar la sesión y no la repite', async () => {
    const { world, handler } = await afterLastSessionPoll();

    world.setNow(AFTER_CLOSE);
    const first = await handler.run();
    world.setNow(new Date('2026-11-30T21:15:00Z'));
    const second = await handler.run();
    world.setNow(new Date('2026-12-01T03:00:00Z'));
    const third = await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'SPY']]);
    expect(first).toMatchObject({
      symbols: 2,
      rows: 2,
      failures: 0,
      detail: 'pasada final tras el cierre de 2 símbolo(s)',
    });
    expect(second).toMatchObject({ symbols: 0, detail: 'ningún mercado abierto' });
    expect(third).toMatchObject({ symbols: 0 });
  });

  it('la cotización guardada tras la pasada es la de después del cierre', async () => {
    const { world, handler } = await afterLastSessionPoll(['AAPL']);
    const id = world.instruments.idOf('AAPL');
    expect(world.quotes.quotes.get(id)?.writtenAt).toEqual(LAST_POLL);

    world.setNow(AFTER_CLOSE);
    await handler.run();

    expect(world.quotes.quotes.get(id)?.writtenAt).toEqual(AFTER_CLOSE);
  });

  it('no hay pasada final mientras la sesión está abierta (y ni siquiera consulta la BD)', async () => {
    const { world, handler } = await setup(EQUITIES, LAST_POLL);
    const writtenAt = vi.spyOn(world.quotes, 'writtenAt');

    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'SPY']]);
    expect(writtenAt).not.toHaveBeenCalled();
  });

  it('un minuto antes del cierre todavía es sondeo normal; a las 21:00 en punto, pasada final', async () => {
    const { world, handler } = await setup(['AAPL'], new Date('2026-11-30T20:59:00Z'));
    await handler.run();
    expect(world.sink.written).toHaveLength(1);

    world.setNow(new Date('2026-11-30T21:00:00Z'));
    const summary = await handler.run();

    expect(summary.detail).toBe('pasada final tras el cierre de 1 símbolo(s)');
    expect(world.provider.calls.getQuotes).toEqual([['AAPL'], ['AAPL']]);
  });

  it('va en la MISMA llamada que las divisas y la cripto, que siguen abiertas', async () => {
    const { world, handler } = await afterLastSessionPoll(TRACKED);

    world.setNow(new Date('2026-11-30T22:00:00Z'));
    await handler.run();
    world.setNow(new Date('2026-11-30T22:15:00Z'));
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([
      ['AAPL', 'SPY', 'EUR/USD', 'BTC/USD'],
      ['EUR/USD', 'BTC/USD'],
    ]);
  });

  it('solo hace pasada final de las acciones y ETF: la cripto de un fin de semana no la necesita', async () => {
    const { world, handler } = await setup(['AAPL', 'BTC/USD'], new Date('2026-11-27T20:59:50Z'));
    await handler.run();
    world.provider.calls.getQuotes.length = 0;

    world.setNow(new Date('2026-11-28T10:00:00Z')); // sábado
    await handler.run();
    world.setNow(new Date('2026-11-28T10:00:10Z'));
    await handler.run();

    // Sábado: pasada final de AAPL (junto a la cripto, que se consulta siempre) y después, solo cripto.
    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'BTC/USD'], ['BTC/USD']]);
  });

  it('el fin de semana hace la pasada final una sola vez, la del cierre del viernes', async () => {
    const { world, handler } = await afterLastSessionPoll(
      ['AAPL'],
      new Date('2026-12-04T20:59:50Z'),
    );

    world.setNow(new Date('2026-12-05T10:00:00Z')); // sábado
    await handler.run();
    world.setNow(new Date('2026-12-06T10:00:00Z')); // domingo
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
  });

  it('el lunes siguiente, tras la apertura, vuelve el sondeo normal y no hay pasada final', async () => {
    const { world, handler } = await afterLastSessionPoll(
      ['AAPL'],
      new Date('2026-12-04T20:59:50Z'),
    );
    world.setNow(new Date('2026-12-05T10:00:00Z'));
    await handler.run();
    world.provider.calls.getQuotes.length = 0;

    world.setNow(new Date('2026-12-07T16:00:00Z')); // lunes en sesión
    const summary = await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
    expect(summary.detail).toBeUndefined();
  });

  it('si ya hay una cotización guardada tras el cierre (el worker se reinició), no la repite', async () => {
    const { world, handler } = await afterLastSessionPoll(['AAPL']);
    world.setNow(AFTER_CLOSE);
    await handler.run();
    world.provider.calls.getQuotes.length = 0;

    // Un worker nuevo: no recuerda la pasada, pero la BD tiene la cotización posterior al cierre.
    const restarted = new QuotesPollHandler({
      ...world.context,
      provider: world.provider,
      instruments: world.instruments,
      quotes: world.quotes,
      sink: world.sink,
      getStaleAfterSeconds: () => STALE_AFTER_SECONDS,
    });
    world.setNow(new Date('2026-11-30T23:00:00Z'));
    const summary = await restarted.run();

    expect(world.provider.calls.getQuotes).toEqual([]);
    expect(summary).toMatchObject({ symbols: 0, detail: 'ningún mercado abierto' });
  });

  it('si la última cotización guardada es anterior al cierre y el worker se reinicia, la completa', async () => {
    const { world } = await afterLastSessionPoll(['AAPL']);
    const restarted = new QuotesPollHandler({
      ...world.context,
      provider: world.provider,
      instruments: world.instruments,
      quotes: world.quotes,
      sink: world.sink,
      getStaleAfterSeconds: () => STALE_AFTER_SECONDS,
    });

    world.setNow(new Date('2026-11-30T23:00:00Z'));
    await restarted.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
  });

  it('si un símbolo nunca tuvo cotización, con el mercado cerrado recibe la del último cierre (1 crédito)', async () => {
    const { world, handler } = await setup(['AAPL'], new Date('2026-11-30T23:00:00Z'));

    const summary = await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
    expect(summary).toMatchObject({ symbols: 1, rows: 1 });
    expect(world.sink.symbols).toEqual(['AAPL']);
  });

  it('de madrugada (antes de la apertura) también: es la del cierre de ayer', async () => {
    // martes 03:00 UTC = 22:00 del lunes en Lima: la bolsa lleva horas cerrada
    const { world, handler } = await setup(['AAPL', 'MSFT'], new Date('2026-12-01T03:00:00Z'));

    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'MSFT']]);
  });

  it('sin cotización guardada la pasada sigue siendo UNA por cierre: no se repite aunque el proveedor no la devuelva', async () => {
    const { world, handler } = await setup(['AAPL', 'MSFT'], new Date('2026-12-01T03:00:00Z'));
    world.provider.getQuotes = async (symbols: string[]) => {
      world.provider.calls.getQuotes.push([...symbols]);
      return []; // el proveedor no devuelve ninguna
    };

    await handler.run();
    await handler.run();
    await handler.run({ staleOnly: true });

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'MSFT']]);
    expect(world.logger.text('warn')).toContain('no devolvió 2 de 2 cotizaciones');
  });

  it('al día siguiente, tras otro cierre, vuelve a pedirla si seguía sin cotización', async () => {
    const { world, handler } = await setup(['AAPL'], new Date('2026-12-01T03:00:00Z'));
    world.provider.getQuotes = async (symbols: string[]) => {
      world.provider.calls.getQuotes.push([...symbols]);
      return [];
    };

    await handler.run();
    world.setNow(new Date('2026-12-02T03:00:00Z'));
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL'], ['AAPL']]);
  });

  it('un ETF de EE.UU. y un par de divisas sin cotización, en fin de semana, también reciben la del cierre', async () => {
    const { world, handler } = await setup(['SPY', 'USD/MXN'], new Date('2026-12-05T10:00:00Z'));

    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['SPY', 'USD/MXN']]);
  });

  it('con la pasada de un símbolo recién seguido no se piden los que ya tienen la cotización del cierre', async () => {
    const { world, handler } = await afterLastSessionPoll(['AAPL']);
    world.setNow(new Date('2026-11-30T21:05:00Z'));
    await handler.run(); // pasada final de AAPL
    world.provider.calls.getQuotes.length = 0;
    // MSFT pasa a seguirse con la bolsa cerrada: solo se pide ella.
    world.instruments.seed([{ symbol: 'MSFT', isTracked: true }]);

    await handler.run({ staleOnly: true });

    expect(world.provider.calls.getQuotes).toEqual([['MSFT']]);
  });

  it('solo incluye los símbolos que la necesitan: los que ya tienen la de cierre se saltan', async () => {
    const { world, handler } = await afterLastSessionPoll(['AAPL', 'MSFT']);
    // MSFT ya tiene una cotización posterior al cierre.
    const [msft] = await world.provider.getQuotes(['MSFT']);
    await world.quotes.upsertMany(
      [msft!],
      new Map([['MSFT', world.instruments.idOf('MSFT')]]),
      new Date('2026-11-30T21:00:05Z'),
    );
    world.provider.calls.getQuotes.length = 0;

    world.setNow(new Date('2026-11-30T21:01:00Z'));
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
  });

  it('los ETF irlandeses nunca entran en la pasada final', async () => {
    const { world, handler } = await setup(['CSPX.L', 'SXR8.DE'], new Date('2026-11-30T23:00:00Z'));

    const summary = await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([]);
    expect(summary.symbols).toBe(0);
  });

  it('si el proveedor falla, la pasada se reintenta en el siguiente sondeo', async () => {
    const { world, handler } = await afterLastSessionPoll(['AAPL']);
    world.setNow(AFTER_CLOSE);
    world.provider.quotesError = marketError('rate_limit');

    await expect(handler.run()).rejects.toMatchObject({ code: 'rate_limit' });
    world.provider.quotesError = undefined;
    world.setNow(new Date('2026-11-30T21:00:40Z'));
    await handler.run();
    world.setNow(new Date('2026-11-30T21:01:00Z'));
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL'], ['AAPL']]);
    expect(world.sink.symbols).toEqual(['AAPL', 'AAPL']);
  });

  it('si el proveedor no devuelve un símbolo, avisa y NO lo repite en cada sondeo', async () => {
    const { world, handler } = await afterLastSessionPoll(['AAPL', 'MSFT']);
    world.provider.getQuotes = async (symbols) => {
      world.provider.calls.getQuotes.push(symbols);
      return (await world.provider['inner'].getQuotes(symbols)).filter((q) => q.symbol === 'AAPL');
    };

    world.setNow(AFTER_CLOSE);
    const first = await handler.run();
    world.setNow(new Date('2026-11-30T21:15:00Z'));
    await handler.run();

    expect(first).toMatchObject({ symbols: 2, rows: 1, failures: 1 });
    expect(world.logger.text('warn')).toContain('no devolvió 1 de 2 cotizaciones (MSFT)');
    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'MSFT']]);
  });

  it('no hace pasada final de los instrumentos desactivados ni de los no seguidos', async () => {
    const { world, handler } = await afterLastSessionPoll(['AAPL', 'MSFT']);
    world.instruments.rows.get('MSFT')!.isActive = false;
    world.instruments.rows.get('NVDA')!.isTracked = false;

    world.setNow(AFTER_CLOSE);
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
  });

  it('respeta el horario de verano: el cierre es a las 20:00 UTC', async () => {
    const { world, handler } = await afterLastSessionPoll(
      ['AAPL'],
      new Date('2026-07-13T19:59:50Z'),
    );

    world.setNow(new Date('2026-07-13T20:00:05Z'));
    const summary = await handler.run();

    expect(summary.detail).toBe('pasada final tras el cierre de 1 símbolo(s)');
    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
  });

  it('una pasada final por cada cierre: al día siguiente vuelve a haberla', async () => {
    const { world, handler } = await afterLastSessionPoll(['AAPL']);
    world.setNow(AFTER_CLOSE);
    await handler.run();

    // Martes: sesión completa y otro cierre.
    world.setNow(new Date('2026-12-01T20:59:50Z'));
    await handler.run();
    world.setNow(new Date('2026-12-01T21:00:10Z'));
    await handler.run();

    expect(world.provider.calls.getQuotes).toEqual([['AAPL'], ['AAPL'], ['AAPL']]);
  });
});

describe('QuotesPollHandler con staleOnly (sondeo puntual del arranque)', () => {
  const MINUTE = 60_000;

  /** Guarda una cotización de `symbol` escrita hace `ageMs` respecto al reloj del mundo. */
  async function seedQuote(
    world: Awaited<ReturnType<typeof setup>>['world'],
    symbol: string,
    ageMs: number,
  ) {
    const [quote] = await world.provider.getQuotes([symbol]);
    await world.quotes.upsertMany(
      [quote!],
      new Map([[symbol, world.instruments.idOf(symbol)]]),
      new Date(world.now().getTime() - ageMs),
    );
    world.provider.calls.getQuotes.length = 0;
  }

  it('sin ninguna cotización guardada pide todos los símbolos con el mercado abierto', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD', 'BTC/USD', 'CSPX.L']);

    const summary = await handler.run({ staleOnly: true });

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'EUR/USD', 'BTC/USD']]);
    expect(summary).toMatchObject({ symbols: 3, rows: 3 });
  });

  it('solo pide los que no tienen cotización o la tienen más vieja que el intervalo', async () => {
    const { world, handler } = await setup(['AAPL', 'SPY', 'EUR/USD', 'BTC/USD']);
    await seedQuote(world, 'AAPL', 5 * MINUTE); // al día
    await seedQuote(world, 'SPY', 16 * MINUTE); // vieja (más de 900 s)
    await seedQuote(world, 'EUR/USD', 14 * MINUTE); // al día
    // BTC/USD no tiene ninguna

    const summary = await handler.run({ staleOnly: true });

    expect(world.provider.calls.getQuotes).toEqual([['SPY', 'BTC/USD']]);
    expect(summary).toMatchObject({ symbols: 2, rows: 2 });
  });

  it('una cotización de exactamente el intervalo todavía no está vieja', async () => {
    const { world, handler } = await setup(['AAPL']);
    await seedQuote(world, 'AAPL', STALE_AFTER_SECONDS * 1000);

    await handler.run({ staleOnly: true });

    expect(world.provider.calls.getQuotes).toEqual([]);
  });

  it('con todas las cotizaciones al día no llama al proveedor (un reinicio seguido no gasta créditos)', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD', 'BTC/USD']);
    for (const symbol of ['AAPL', 'EUR/USD', 'BTC/USD']) await seedQuote(world, symbol, MINUTE);

    const summary = await handler.run({ staleOnly: true });

    expect(world.provider.calls.getQuotes).toEqual([]);
    expect(summary).toMatchObject({ symbols: 0, rows: 0, detail: 'las cotizaciones están al día' });
  });

  it('con el mercado cerrado también pide los que no tienen ninguna cotización (la del último cierre), una sola vez', async () => {
    // sábado: solo la cripto está abierta, pero acciones y divisas sin cotización reciben la del viernes
    const { world, handler } = await setup(
      ['AAPL', 'EUR/USD', 'BTC/USD'],
      new Date('2026-11-28T16:00:00Z'),
    );

    await handler.run({ staleOnly: true });
    await handler.run({ staleOnly: true });

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'EUR/USD', 'BTC/USD']]);
  });

  it('nunca pide los ETF irlandeses, aunque no tengan cotización', async () => {
    const { world, handler } = await setup(['AAPL', 'CSPX.L', 'SXR8.DE']);

    await handler.run({ staleOnly: true });

    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
  });

  it('sin staleOnly pide todo aunque las cotizaciones estén al día (sondeo normal)', async () => {
    const { world, handler } = await setup(['AAPL', 'EUR/USD']);
    await seedQuote(world, 'AAPL', MINUTE);
    await seedQuote(world, 'EUR/USD', MINUTE);

    await handler.run({});

    expect(world.provider.calls.getQuotes).toEqual([['AAPL', 'EUR/USD']]);
  });

  it('no marca la pasada final de un símbolo que no se pidió por estar al día', async () => {
    // Son las 21:10 UTC, tras el cierre (21:00). La cotización guardada (20:50) es anterior al
    // cierre, así que necesita la pasada final, pero con un intervalo de 1 h está «al día».
    const world = await createWorld(['AAPL'], new Date('2026-11-30T21:10:00Z'));
    const handler = new QuotesPollHandler({
      ...world.context,
      provider: world.provider,
      instruments: world.instruments,
      quotes: world.quotes,
      sink: world.sink,
      getStaleAfterSeconds: () => 3600,
    });
    await seedQuote(world, 'AAPL', 20 * MINUTE);

    await handler.run({ staleOnly: true });
    expect(world.provider.calls.getQuotes).toEqual([]);

    // El sondeo normal posterior sí hace la pasada final: no se había marcado como hecha.
    const summary = await handler.run({});
    expect(world.provider.calls.getQuotes).toEqual([['AAPL']]);
    expect(summary.detail).toContain('pasada final');
  });
});
