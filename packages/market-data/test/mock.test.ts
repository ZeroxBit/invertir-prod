import {
  CANDLES_MAX_LIMIT,
  TIMEFRAMES,
  isIntraday,
  isValidSymbol,
  sessionDateToUnix,
  type Candle,
  type Timeframe,
} from '@invertir/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MOCK_CATALOG, MockMarketDataProvider, isIrishListed, supportsIntraday } from '../src';
import { PriceModel } from '../src/mock/price-model';

const SYMBOLS = MOCK_CATALOG.map((spec) => spec.symbol);
/** Los instrumentos con velas intradía (todos menos los ETF irlandeses, que solo tienen diarias). */
const INTRADAY_SYMBOLS = SYMBOLS.filter(supportsIntraday);
const IRISH_SYMBOLS = SYMBOLS.filter(isIrishListed);
const STOCK_LIKE = MOCK_CATALOG.filter((s) => s.type === 'stock' || s.type === 'etf').map(
  (s) => s.symbol,
);

// Lunes 30 de nov. de 2026, 10:28:30 en Nueva York (EST, UTC-5): el mercado está abierto.
const MONDAY_OPEN = '2026-11-30T15:28:30Z';

function providerAt(iso: string) {
  return new MockMarketDataProvider({ now: () => Date.parse(iso) });
}

const nyTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const nyDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Día de la semana y minutos desde la medianoche en Nueva York, calculados con Intl (independiente del mock). */
function ny(sec: number) {
  const parts = Object.fromEntries(
    nyTime.formatToParts(new Date(sec * 1000)).map((p) => [p.type, p.value]),
  );
  return {
    weekday: parts.weekday as string,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
    date: nyDay.format(new Date(sec * 1000)),
  };
}

const utcDate = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);
const utcWeekday = (sec: number) => new Date(sec * 1000).getUTCDay(); // 0 = domingo

/** Combina velas consecutivas en una. */
function merge(parts: Candle[]) {
  return {
    open: parts[0]?.open,
    high: Math.max(...parts.map((c) => c.high)),
    low: Math.min(...parts.map((c) => c.low)),
    close: parts[parts.length - 1]?.close,
    volume: parts.reduce((sum, c) => sum + c.volume, 0),
  };
}

/** Los campos OHLCV de una vela (sin `time`). */
const pick = ({ open, high, low, close, volume }: Candle) => ({ open, high, low, close, volume });

/**
 * Invariantes de toda serie de velas del mock: tiempos enteros, ascendentes y no futuros; OHLC
 * coherente con precios finitos y positivos; y volumen entero > 0 en acciones y ETF, 0 en el resto.
 */
function expectValidCandles(
  candles: Candle[],
  spec: (typeof MOCK_CATALOG)[number],
  nowSec: number,
): void {
  candles.forEach((c, i) => {
    if (i > 0) expect(c.time).toBeGreaterThan(candles[i - 1]!.time);
    expect(Number.isInteger(c.time)).toBe(true);
    expect(c.time).toBeLessThanOrEqual(nowSec);
    for (const price of [c.open, c.high, c.low, c.close]) {
      expect(Number.isFinite(price)).toBe(true);
      expect(price).toBeGreaterThan(0);
    }
    expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
    expect(Math.max(c.open, c.close)).toBeLessThanOrEqual(c.high);
    if (spec.type === 'stock' || spec.type === 'etf') {
      expect(c.volume).toBeGreaterThan(0);
      expect(Number.isInteger(c.volume)).toBe(true);
    } else {
      expect(c.volume).toBe(0);
    }
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MockMarketDataProvider: catálogo', () => {
  it('lista unos 20 instrumentos de EE.UU. con los símbolos pedidos', async () => {
    const instruments = await providerAt(MONDAY_OPEN).listInstruments();
    const symbols = instruments.map((i) => i.symbol);

    expect(instruments.length).toBeGreaterThanOrEqual(20);
    expect(new Set(symbols).size).toBe(symbols.length);
    for (const expected of [
      'AAPL',
      'MSFT',
      'NVDA',
      'AMZN',
      'GOOGL',
      'META',
      'TSLA',
      'JPM',
      'V',
      'XOM',
      'KO',
      'DIS',
      'NFLX',
      'AMD',
      'SPY',
      'QQQ',
      'DIA',
      'IWM',
      'EUR/USD',
      'USD/MXN',
      'GBP/USD',
      'BTC/USD',
      'ETH/USD',
    ]) {
      expect(symbols).toContain(expected);
    }
    expect(symbols.every(isValidSymbol)).toBe(true);
  });

  it('clasifica por tipo, bolsa y divisa', async () => {
    const instruments = await providerAt(MONDAY_OPEN).listInstruments();
    const by = new Map(instruments.map((i) => [i.symbol, i]));

    expect(by.get('AAPL')).toMatchObject({
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
      country: 'United States',
      micCode: 'XNGS',
    });
    expect(by.get('JPM')).toMatchObject({ exchange: 'NYSE', type: 'stock' });
    for (const etf of ['SPY', 'QQQ', 'DIA', 'IWM']) expect(by.get(etf)?.type).toBe('etf');
    expect(by.get('EUR/USD')).toMatchObject({ type: 'forex', currency: 'USD', exchange: 'FOREX' });
    expect(by.get('USD/MXN')).toMatchObject({ type: 'forex', currency: 'MXN' });
    expect(by.get('GBP/USD')).toMatchObject({ type: 'forex', currency: 'USD', exchange: 'FOREX' });
    expect(by.get('BTC/USD')).toMatchObject({
      type: 'crypto',
      currency: 'USD',
      exchange: 'CRYPTO',
    });

    for (const i of instruments.filter((x) => x.country !== 'Ireland')) {
      if (i.type === 'stock' || i.type === 'etf') expect(['NASDAQ', 'NYSE']).toContain(i.exchange);
      expect(i.name.length).toBeGreaterThan(0);
    }
  });

  it('informa el micCode de acciones y ETF (y no el de divisas ni cripto)', async () => {
    const by = new Map(
      (await providerAt(MONDAY_OPEN).listInstruments()).map((i) => [i.symbol, i.micCode]),
    );
    expect(by.get('AAPL')).toBe('XNGS');
    expect(by.get('QQQ')).toBe('XNGS');
    expect(by.get('JPM')).toBe('XNYS');
    expect(by.get('SPY')).toBe('ARCX');
    expect(by.get('IWM')).toBe('ARCX');
    expect(by.get('CSPX.L')).toBe('XLON');
    expect(by.get('EXUS.DE')).toBe('XETR');
    expect(by.get('EUR/USD')).toBeUndefined();
    expect(by.get('BTC/USD')).toBeUndefined();
    const search = await providerAt(MONDAY_OPEN).searchInstruments('aapl');
    expect(search[0]?.micCode).toBe('XNGS');
  });

  it('devuelve copias: modificar el resultado no altera el catálogo', async () => {
    const provider = providerAt(MONDAY_OPEN);
    const first = await provider.listInstruments();
    first[0]!.name = 'MODIFICADO';
    first.pop();
    expect((await provider.listInstruments())[0]?.name).toBe('Apple Inc.');
    expect(await provider.listInstruments()).toHaveLength(MOCK_CATALOG.length);
  });

  it('los precios base son realistas', () => {
    for (const spec of MOCK_CATALOG) {
      expect(spec.basePrice).toBeGreaterThan(0);
    }
    const base = (symbol: string) => MOCK_CATALOG.find((s) => s.symbol === symbol)!.basePrice;
    expect(base('EUR/USD')).toBeGreaterThan(0.8);
    expect(base('EUR/USD')).toBeLessThan(1.5);
    expect(base('GBP/USD')).toBeGreaterThan(1);
    expect(base('GBP/USD')).toBeLessThan(1.7);
    expect(base('USD/MXN')).toBeGreaterThan(15);
    expect(base('USD/MXN')).toBeLessThan(25);
    expect(base('BTC/USD')).toBeGreaterThan(10_000);
  });

  it('tiene nombre mock', () => {
    expect(providerAt(MONDAY_OPEN).name).toBe('mock');
  });
});

describe('MockMarketDataProvider.searchInstruments', () => {
  const provider = providerAt(MONDAY_OPEN);

  it('encuentra por símbolo exacto, sin distinguir mayúsculas', async () => {
    expect((await provider.searchInstruments('aapl'))[0]).toEqual({
      symbol: 'AAPL',
      name: 'Apple Inc.',
      exchange: 'NASDAQ',
      type: 'stock',
      currency: 'USD',
      micCode: 'XNGS',
    });
  });

  it('encuentra por nombre', async () => {
    expect((await provider.searchInstruments('apple')).map((r) => r.symbol)).toEqual(['AAPL']);
    expect((await provider.searchInstruments('bitcoin'))[0]?.symbol).toBe('BTC/USD');
  });

  it('ordena: símbolo exacto, luego prefijo de símbolo, luego el resto', async () => {
    const results = (await provider.searchInstruments('a')).map((r) => r.symbol);
    expect(results[0]).toBe('AAPL'); // empieza por "a" (símbolo) y va primero en el catálogo
    const spy = (await provider.searchInstruments('spy')).map((r) => r.symbol);
    expect(spy[0]).toBe('SPY');
    // "V" es un símbolo exacto y debe ir por delante de los que solo lo contienen.
    expect((await provider.searchInstruments('v'))[0]?.symbol).toBe('V');
  });

  it('encuentra pares de divisas por una parte del símbolo', async () => {
    expect((await provider.searchInstruments('eur'))[0]?.symbol).toBe('EUR/USD');
    expect((await provider.searchInstruments('eur/usd'))[0]?.symbol).toBe('EUR/USD');
    expect((await provider.searchInstruments('gbp'))[0]?.symbol).toBe('GBP/USD');
  });

  it('respeta el límite (10 por defecto)', async () => {
    expect((await provider.searchInstruments('a')).length).toBe(10);
    expect(await provider.searchInstruments('a', 3)).toHaveLength(3);
  });

  it('devuelve vacío sin coincidencias o con texto vacío', async () => {
    expect(await provider.searchInstruments('zzzzzz')).toEqual([]);
    expect(await provider.searchInstruments('   ')).toEqual([]);
  });

  it('rechaza un límite inválido', async () => {
    await expect(provider.searchInstruments('a', 0)).rejects.toMatchObject({ code: 'bad_request' });
  });
});

describe('MockMarketDataProvider: determinismo', () => {
  it('dos instancias con el mismo "ahora" devuelven exactamente lo mismo', async () => {
    const a = providerAt(MONDAY_OPEN);
    const b = providerAt(MONDAY_OPEN);
    for (const symbol of ['AAPL', 'EUR/USD', 'BTC/USD']) {
      for (const tf of TIMEFRAMES) {
        // Cada instancia empieza con la caché fría y cada vela semanal o mensual agrega cientos
        // de barras de 1m: una muestra corta basta (la 1d anterior deja parte de los días en
        // caché y parte sin calcular, que es el caso mixto que interesa comparar).
        const limit = tf === '1w' ? 8 : tf === '1M' ? 3 : 24;
        expect(await a.getCandles(symbol, tf, { limit })).toEqual(
          await b.getCandles(symbol, tf, { limit }),
        );
      }
    }
    expect(await a.getQuotes(SYMBOLS)).toEqual(await b.getQuotes(SYMBOLS));
  });

  it('una vela ya cerrada no cambia con el paso del tiempo', async () => {
    const earlier = providerAt('2026-11-30T15:28:30Z');
    const later = providerAt('2026-12-05T18:00:00Z');
    for (const symbol of ['AAPL', 'EUR/USD', 'BTC/USD']) {
      for (const tf of ['1m', '5m', '1h', '1d'] as const) {
        const past = await earlier.getCandles(symbol, tf, { limit: 60 });
        const lastKnown = past[past.length - 1]!.time;
        const from = new Date(past[0]!.time * 1000);
        const to = new Date(lastKnown * 1000);
        const again = await later.getCandles(symbol, tf, { from, to, limit: 60 });
        // La última vela del pasado puede haber estado "en curso"; las demás son definitivas.
        expect(again.slice(0, -1)).toEqual(past.slice(0, -1));
      }
    }
  });

  it('no usa Math.random', async () => {
    vi.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Math.random no debe usarse');
    });
    const provider = providerAt(MONDAY_OPEN);
    await provider.getQuotes(SYMBOLS);
    for (const tf of TIMEFRAMES) await provider.getCandles('AAPL', tf, { limit: 50 });
  });

  it('el precio no depende del orden de las consultas ni de la caché', async () => {
    // La instancia caliente guarda en caché un año de sesiones y calcula el resto de las 60
    // semanas pedidas (caché parcial); la fría lo calcula todo desde cero.
    const warm = providerAt(MONDAY_OPEN);
    await warm.getCandles('AAPL', '1d', { limit: 150 });
    await warm.getCandles('AAPL', '1M', { limit: 12 });
    const cold = providerAt(MONDAY_OPEN);
    expect(await warm.getCandles('AAPL', '1w', { limit: 60 })).toEqual(
      await cold.getCandles('AAPL', '1w', { limit: 60 }),
    );
  });

  it('da valores concretos conocidos (guarda de regresión del generador)', async () => {
    // Si cambias el generador de precios a propósito, actualiza estos valores.
    const provider = providerAt(MONDAY_OPEN);
    expect(await provider.getCandles('AAPL', '1m', { limit: 1 })).toEqual([
      { time: 1796052480, open: 351.67, high: 351.86, low: 351.22, close: 351.48, volume: 84794 },
    ]);
    expect(await provider.getCandles('EUR/USD', '1m', { limit: 1 })).toEqual([
      { time: 1796052480, open: 1.08353, high: 1.08374, low: 1.08326, close: 1.08334, volume: 0 },
    ]);
  });

  it('acepta un reloj que devuelve Date o milisegundos', async () => {
    const asDate = new MockMarketDataProvider({ now: () => new Date(MONDAY_OPEN) });
    const asMs = new MockMarketDataProvider({ now: () => Date.parse(MONDAY_OPEN) });
    expect(await asDate.getQuotes(['AAPL'])).toEqual(await asMs.getQuotes(['AAPL']));
  });

  it('sin reloj inyectado usa la hora real y la primera vela es anterior a "ahora"', async () => {
    const provider = new MockMarketDataProvider();
    const [candle] = await provider.getCandles('BTC/USD', '1m', { limit: 1 });
    expect(candle!.time).toBeLessThanOrEqual(Date.now() / 1000);
    expect(candle!.time).toBeGreaterThan(Date.now() / 1000 - 120);
  });
});

describe('MockMarketDataProvider: invariantes de las velas', () => {
  const provider = providerAt(MONDAY_OPEN);

  describe.each(SYMBOLS)('%s', (symbol) => {
    const spec = MOCK_CATALOG.find((s) => s.symbol === symbol)!;

    it.each(TIMEFRAMES)(
      'en %s: ascendentes, OHLC coherente, precios y volumen válidos',
      async (tf) => {
        // Las velas semanales y mensuales agregan miles de barras de 1m. Se piden 48 semanas y 12
        // meses: un año, con todas las longitudes de mes y los dos cambios de horario de verano
        // de 2026. Comparten la caché de días del proveedor; la serie completa de 2010 a hoy se
        // comprueba en "genera el máximo histórico de cada intervalo sin recalcular ningún día".
        const limit = tf === '1w' ? 48 : tf === '1M' ? 12 : 200;
        // De los ETF irlandeses solo hay velas diarias, semanales y mensuales.
        if (isIntraday(tf) && !supportsIntraday(symbol)) {
          await expect(provider.getCandles(symbol, tf, { limit })).rejects.toMatchObject({
            code: 'plan',
            retryable: false,
          });
          return;
        }
        const candles = await provider.getCandles(symbol, tf, { limit });
        expect(candles.length).toBeGreaterThan(0);
        expectValidCandles(candles, spec, Date.parse(MONDAY_OPEN) / 1000);
      },
    );
  });

  it('los precios se mueven alrededor del precio base (entre el 40 % y el 250 %)', async () => {
    for (const spec of MOCK_CATALOG) {
      // El último año completo (de 1 dic. 2025 a "ahora"): los días que ya generaron los tests
      // anteriores y que están en la caché de `provider`, en vez de 500 sesiones más atrás.
      const daily = await provider.getCandles(spec.symbol, '1d', {
        from: new Date('2025-12-01T00:00:00Z'),
      });
      expect(daily.length).toBeGreaterThan(200);
      for (const c of daily) {
        expect(c.low).toBeGreaterThan(spec.basePrice * 0.4);
        expect(c.high).toBeLessThan(spec.basePrice * 2.5);
      }
    }
  });

  it('las velas de 1m se mueven poco de un minuto al siguiente dentro de la sesión', async () => {
    const candles = await provider.getCandles('AAPL', '1m', { limit: 300 });
    for (let i = 1; i < candles.length; i++) {
      if (candles[i]!.time - candles[i - 1]!.time !== 60) continue; // salta el cambio de sesión
      expect(candles[i]!.open).toBe(candles[i - 1]!.close);
      expect(Math.abs(candles[i]!.close / candles[i - 1]!.close - 1)).toBeLessThan(0.01);
    }
  });
});

describe('MockMarketDataProvider: sesiones', () => {
  // Los tests de velas diarias, semanales y mensuales comparten esta instancia (lunes tras el
  // cierre): así los días ya agregados salen de su caché en vez de recalcularse en cada test. El
  // resultado es el mismo con la caché fría o caliente, como comprueba "el precio no depende del
  // orden de las consultas ni de la caché".
  const afterClose = providerAt('2026-11-30T22:00:00Z');

  describe('acciones y ETF: 9:30 a 16:00 de Nueva York, de lunes a viernes', () => {
    // Cada rango cruza un cambio de horario de verano (8 mar. y 1 nov. de 2026).
    it.each([
      ['hora de verano (EDT)', '2026-06-12T20:30:00Z'],
      ['cruzando el inicio del horario de verano', '2026-03-17T20:30:00Z'],
      ['cruzando el fin del horario de verano', '2026-11-10T20:30:00Z'],
      ['invierno (EST)', '2026-01-20T20:30:00Z'],
    ])('1m en %s', async (_name, iso) => {
      const candles = await providerAt(iso).getCandles('AAPL', '1m', { limit: 5000 });
      const byDay = new Map<string, Candle[]>();
      for (const c of candles) {
        const t = ny(c.time);
        expect(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']).toContain(t.weekday);
        expect(t.minutes).toBeGreaterThanOrEqual(9 * 60 + 30);
        expect(t.minutes).toBeLessThan(16 * 60);
        byDay.set(t.date, [...(byDay.get(t.date) ?? []), c]);
      }
      expect(byDay.size).toBeGreaterThan(10);
      // Todas las sesiones completas tienen 390 barras, de las 9:30 a las 15:59.
      const days = [...byDay.entries()].sort();
      for (const [, bars] of days.slice(1, -1)) {
        expect(bars).toHaveLength(390);
        expect(ny(bars[0]!.time).minutes).toBe(9 * 60 + 30);
        expect(ny(bars[389]!.time).minutes).toBe(15 * 60 + 59);
        for (let i = 1; i < bars.length; i++) expect(bars[i]!.time - bars[i - 1]!.time).toBe(60);
      }
    });

    it('las velas de 1h empiezan a las 9:30 y la última dura media hora', async () => {
      const candles = await providerAt('2026-11-30T22:00:00Z').getCandles('MSFT', '1h', {
        limit: 70,
      });
      const lastDay = candles.filter((c) => ny(c.time).date === '2026-11-30');
      expect(lastDay.map((c) => ny(c.time).minutes)).toEqual(
        [9.5, 10.5, 11.5, 12.5, 13.5, 14.5, 15.5].map((h) => h * 60),
      );
    });

    it('las velas de 4h son de 9:30 a 13:30 y de 13:30 a 16:00', async () => {
      const candles = await providerAt('2026-11-30T22:00:00Z').getCandles('SPY', '4h', {
        limit: 4,
      });
      expect(candles.map((c) => ny(c.time).minutes)).toEqual([570, 810, 570, 810]);
    });

    it('cuenta las velas por sesión en cada intervalo intradía', async () => {
      const provider = providerAt('2026-11-30T22:00:00Z'); // lunes tras el cierre
      const perDay: Record<string, number> = {
        '1m': 390,
        '5m': 78,
        '15m': 26,
        '30m': 13,
        '1h': 7,
        '4h': 2,
      };
      for (const [tf, count] of Object.entries(perDay)) {
        const candles = await provider.getCandles('QQQ', tf as Timeframe, { limit: count });
        expect(new Set(candles.map((c) => ny(c.time).date))).toEqual(new Set(['2026-11-30']));
      }
    });

    it('fuera del horario devuelve la última sesión: antes de la apertura y el fin de semana', async () => {
      // Lunes 08:00 NY (13:00Z): la última barra es la del viernes a las 15:59 NY (20:59Z).
      const pre = await providerAt('2026-11-30T13:00:00Z').getCandles('AAPL', '1m', { limit: 1 });
      expect(pre[0]!.time).toBe(Date.UTC(2026, 10, 27, 20, 59) / 1000);
      // Lunes 17:00 NY: la barra de las 15:59.
      const after = await providerAt('2026-11-30T22:00:00Z').getCandles('AAPL', '1m', { limit: 1 });
      expect(after[0]!.time).toBe(Date.UTC(2026, 10, 30, 20, 59) / 1000);
      // Sábado a mediodía: sigue siendo la del viernes.
      const weekend = await providerAt('2026-11-28T17:00:00Z').getCandles('AAPL', '1m', {
        limit: 1,
      });
      expect(weekend[0]!.time).toBe(Date.UTC(2026, 10, 27, 20, 59) / 1000);
    });

    it('en el segundo exacto de la apertura ya existe la barra de las 9:30', async () => {
      const open = await providerAt('2026-11-30T14:30:00Z').getCandles('AAPL', '1m', { limit: 2 });
      expect(open.map((c) => c.time)).toEqual([
        Date.UTC(2026, 10, 27, 20, 59) / 1000, // última barra del viernes
        Date.UTC(2026, 10, 30, 14, 30) / 1000, // 9:30 NY del lunes
      ]);
      // Un segundo antes de la apertura todavía no existe la barra de las 9:30.
      const before = await providerAt('2026-11-30T14:29:59Z').getCandles('AAPL', '1m', {
        limit: 1,
      });
      expect(before[0]!.time).toBe(Date.UTC(2026, 10, 27, 20, 59) / 1000);
    });

    it('el cierre de las 16:00 ya no tiene barra: la última es la de las 15:59', async () => {
      const closed = await providerAt('2026-11-30T21:00:00Z').getCandles('AAPL', '1m', {
        limit: 1,
      });
      expect(closed[0]!.time).toBe(Date.UTC(2026, 10, 30, 20, 59) / 1000);
    });
  });

  describe('forex: 24 horas de lunes a viernes', () => {
    it('no hay velas el sábado ni el domingo (UTC) y cada día tiene 1440 barras de 1m', async () => {
      const candles = await providerAt('2026-12-04T23:59:30Z').getCandles('EUR/USD', '1m', {
        limit: 5000,
      });
      const days = new Map<string, number>();
      for (const c of candles) {
        expect([0, 6]).not.toContain(utcWeekday(c.time));
        days.set(utcDate(c.time), (days.get(utcDate(c.time)) ?? 0) + 1);
      }
      expect(days.get('2026-12-04')).toBe(1440);
      expect(days.get('2026-12-03')).toBe(1440);
      expect(days.has('2026-12-05')).toBe(false);
    });

    it('en fin de semana la última vela es la del viernes a las 23:59 UTC', async () => {
      const sunday = await providerAt('2026-11-29T12:00:00Z').getCandles('USD/MXN', '1m', {
        limit: 1,
      });
      expect(sunday[0]!.time).toBe(Date.UTC(2026, 10, 27, 23, 59) / 1000);
    });

    it('el lunes a las 00:00 UTC empieza la semana', async () => {
      const candles = await providerAt('2026-11-30T00:00:30Z').getCandles('EUR/USD', '1m', {
        limit: 2,
      });
      expect(candles.map((c) => c.time)).toEqual([
        Date.UTC(2026, 10, 27, 23, 59) / 1000,
        Date.UTC(2026, 10, 30, 0, 0) / 1000,
      ]);
    });
  });

  describe('cripto: 24x7', () => {
    it('hay una barra de 1m cada minuto, también en fin de semana', async () => {
      const candles = await providerAt('2026-11-29T12:00:30Z').getCandles('BTC/USD', '1m', {
        limit: 3000,
      });
      expect(candles).toHaveLength(3000);
      for (let i = 1; i < candles.length; i++) {
        expect(candles[i]!.time - candles[i - 1]!.time).toBe(60);
      }
      expect(candles.some((c) => utcWeekday(c.time) === 6)).toBe(true);
      expect(candles[candles.length - 1]!.time).toBe(Date.UTC(2026, 10, 29, 12, 0) / 1000);
    });
  });

  describe('velas diarias', () => {
    it('acciones y forex no tienen sábados ni domingos; la cripto sí', async () => {
      const provider = afterClose;
      // 120 velas son unas 24 semanas, con 24 fines de semana que comprobar.
      for (const symbol of ['AAPL', 'SPY', 'EUR/USD']) {
        const candles = await provider.getCandles(symbol, '1d', { limit: 120 });
        expect(candles.every((c) => ![0, 6].includes(utcWeekday(c.time)))).toBe(true);
        // Días consecutivos de lunes a viernes: del viernes se salta al lunes (3 días).
        for (let i = 1; i < candles.length; i++) {
          const gapDays = (candles[i]!.time - candles[i - 1]!.time) / 86400;
          expect(gapDays).toBe(utcWeekday(candles[i]!.time) === 1 ? 3 : 1);
        }
      }
      const crypto = await provider.getCandles('BTC/USD', '1d', { limit: 120 });
      for (let i = 1; i < crypto.length; i++) {
        expect(crypto[i]!.time - crypto[i - 1]!.time).toBe(86400);
      }
    });

    it('llevan las 00:00 UTC de la fecha de la sesión (convención de @invertir/shared)', async () => {
      const provider = afterClose;
      const [monday] = await provider.getCandles('AAPL', '1d', { limit: 1 });
      expect(monday!.time).toBe(sessionDateToUnix('2026-11-30'));
      // Las mensuales agregan cientos de barras: 6 meses (de junio a noviembre) bastan para ver
      // los meses que empiezan en fin de semana (agosto en sábado, noviembre en domingo).
      const limits = { '1d': 24, '1w': 12, '1M': 6 } as const;
      for (const tf of ['1d', '1w', '1M'] as const) {
        for (const symbol of ['AAPL', 'EUR/USD', 'BTC/USD']) {
          const candles = await provider.getCandles(symbol, tf, { limit: limits[tf] });
          expect(candles.every((c) => c.time % 86400 === 0)).toBe(true);
        }
      }
    });

    it('la fecha de la sesión de las acciones es la de Nueva York', async () => {
      const provider = afterClose;
      const minutes = await provider.getCandles('AAPL', '1m', { limit: 5000 });
      const daily = await provider.getCandles('AAPL', '1d', { limit: 30 });
      const sessionDates = new Set(minutes.map((c) => ny(c.time).date));
      const dailyDates = new Set(daily.map((c) => utcDate(c.time)));
      for (const date of sessionDates) expect(dailyDates.has(date)).toBe(true);
    });

    it('el día en curso se agrega solo hasta el minuto actual', async () => {
      const [today] = await providerAt(MONDAY_OPEN).getCandles('AAPL', '1d', { limit: 1 });
      const minutes = await providerAt(MONDAY_OPEN).getCandles('AAPL', '1m', { limit: 59 });
      // 9:30 a 10:28 inclusive: 59 barras.
      expect(pick(today!)).toEqual(merge(minutes));
    });
  });

  describe('velas semanales y mensuales', () => {
    it('las semanales empiezan en lunes y las mensuales el día 1', async () => {
      const provider = afterClose;
      for (const symbol of ['AAPL', 'EUR/USD', 'BTC/USD']) {
        const weekly = await provider.getCandles(symbol, '1w', { limit: 12 });
        expect(weekly.every((c) => utcWeekday(c.time) === 1)).toBe(true);
        const monthly = await provider.getCandles(symbol, '1M', { limit: 6 });
        expect(monthly.every((c) => utcDate(c.time).endsWith('-01'))).toBe(true);
      }
    });
  });
});

describe('MockMarketDataProvider: coherencia entre intervalos', () => {
  const NOW = '2026-11-30T22:00:00Z'; // lunes tras el cierre

  /**
   * Comprueba que cada vela de `tf` es la agregación de las velas de `base` que caen en ella.
   * Solo se comparan las velas que quedan dentro del rango cubierto por `base`.
   */
  async function expectAggregation(
    provider: MockMarketDataProvider,
    symbol: string,
    tf: Timeframe,
    base: Timeframe,
    spanOf: (candle: Candle) => number,
    opts: { partsLimit: number; barsLimit: number; minChecked: number },
  ) {
    const parts = await provider.getCandles(symbol, base, { limit: opts.partsLimit });
    const bars = await provider.getCandles(symbol, tf, { limit: opts.barsLimit });
    const firstPart = parts[0]!.time;
    let checked = 0;
    for (const bar of bars) {
      if (bar.time < firstPart) continue;
      const end = bar.time + spanOf(bar);
      const members = parts.filter((p) => p.time >= bar.time && p.time < end);
      expect(members.length).toBeGreaterThan(0);
      expect(pick(bar)).toEqual(merge(members));
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(opts.minChecked);
  }

  const intradaySpans: Array<[Timeframe, number]> = [
    ['5m', 300],
    ['15m', 900],
    ['30m', 1800],
    ['1h', 3600],
    ['4h', 14400],
  ];

  describe.each(['AAPL', 'EUR/USD', 'BTC/USD'])('%s', (symbol) => {
    // Una instancia por símbolo para todos sus tests: las velas diarias que generan "1w" y "1M"
    // salen de la misma caché de días en vez de recalcular el mismo año de barras de 1m. "1d" va
    // antes y es el primero que pide velas diarias, así que se calcula sin caché y se compara con
    // las barras de 1m, que no pasan por ella.
    const provider = providerAt(NOW);

    it.each(intradaySpans)('%s agrega las barras de 1m', async (tf, span) => {
      await expectAggregation(provider, symbol, tf, '1m', () => span, {
        partsLimit: 5000,
        barsLimit: 25,
        minChecked: 6,
      });
    });

    it('1d agrega las barras de 1m de su sesión', async () => {
      await expectAggregation(provider, symbol, '1d', '1m', () => 86400, {
        partsLimit: 5000,
        barsLimit: 25,
        minChecked: 2,
      });
    });

    it('1w agrega las velas diarias de su semana', async () => {
      // 200 velas diarias cubren de sobra las 25 semanas (175 días) que se comprueban.
      await expectAggregation(provider, symbol, '1w', '1d', () => 7 * 86400, {
        partsLimit: 200,
        barsLimit: 25,
        minChecked: 20,
      });
    });

    it('1M agrega las velas diarias de su mes', async () => {
      // 12 meses (de diciembre de 2025 a noviembre de 2026, con febrero) y 400 velas diarias, que
      // cubren ese año entero también en cripto (365 días).
      const daily = await provider.getCandles(symbol, '1d', { limit: 400 });
      const monthly = await provider.getCandles(symbol, '1M', { limit: 12 });
      let checked = 0;
      for (const bar of monthly) {
        if (bar.time < daily[0]!.time) continue;
        const start = new Date(bar.time * 1000);
        const end = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1) / 1000;
        const members = daily.filter((d) => d.time >= bar.time && d.time < end);
        expect(pick(bar)).toEqual(merge(members));
        checked++;
      }
      expect(checked).toBeGreaterThanOrEqual(10);
    });
  });

  it('la apertura de una barra de 1m es el cierre de la anterior de la misma sesión', async () => {
    for (const symbol of ['AAPL', 'EUR/USD', 'BTC/USD']) {
      const candles = await providerAt(NOW).getCandles(symbol, '1m', { limit: 1000 });
      for (let i = 1; i < candles.length; i++) {
        if (candles[i]!.time - candles[i - 1]!.time === 60) {
          expect(candles[i]!.open).toBe(candles[i - 1]!.close);
        }
      }
    }
  });
});

describe('MockMarketDataProvider.getQuotes', () => {
  const instants: Array<[string, string]> = [
    ['mercado abierto', MONDAY_OPEN],
    ['en el segundo exacto de un minuto', '2026-11-30T15:30:00Z'],
    ['al final de un minuto', '2026-11-30T15:30:59.999Z'],
    ['en la apertura', '2026-11-30T14:30:00Z'],
    ['antes de la apertura', '2026-11-30T13:00:00Z'],
    ['justo en el cierre', '2026-11-30T21:00:00Z'],
    ['tras el cierre', '2026-11-30T23:30:00Z'],
    ['sábado', '2026-11-28T17:00:00Z'],
    ['domingo', '2026-11-29T23:59:59Z'],
    ['lunes en la madrugada UTC', '2026-11-30T00:00:00Z'],
    ['verano (EDT)', '2026-07-15T17:45:10Z'],
  ];

  describe.each(instants)('%s', (_name, iso) => {
    const provider = providerAt(iso);

    it('el price coincide con el close de la última vela de 1m, en todos los instrumentos con intradía', async () => {
      const quotes = await provider.getQuotes(SYMBOLS);
      expect(quotes.map((q) => q.symbol)).toEqual(SYMBOLS);
      for (const quote of quotes.filter((q) => INTRADAY_SYMBOLS.includes(q.symbol))) {
        const [last] = await provider.getCandles(quote.symbol, '1m', { limit: 1 });
        expect(quote.price).toBe(last!.close);
      }
    });

    it('el día en curso de la cotización es la última vela diaria', async () => {
      for (const quote of await provider.getQuotes(SYMBOLS)) {
        const [today] = await provider.getCandles(quote.symbol, '1d', { limit: 1 });
        expect(quote.dayHigh).toBe(today!.high);
        expect(quote.dayLow).toBe(today!.low);
        expect(quote.volume).toBe(today!.volume);
        expect(quote.price).toBe(today!.close);
      }
    });

    it('previousClose es el close del día de sesión anterior y change/changePercent cuadran', async () => {
      for (const quote of await provider.getQuotes(SYMBOLS)) {
        const [previous, today] = await provider.getCandles(quote.symbol, '1d', { limit: 2 });
        expect(today).toBeDefined();
        expect(quote.previousClose).toBe(previous!.close);
        const decimals = MOCK_CATALOG.find((s) => s.symbol === quote.symbol)!.decimals;
        expect(quote.change).toBeCloseTo(quote.price - quote.previousClose, decimals);
        expect(quote.changePercent).toBeCloseTo((quote.change / quote.previousClose) * 100, 3);
        expect(quote.dayLow).toBeLessThanOrEqual(quote.price);
        expect(quote.price).toBeLessThanOrEqual(quote.dayHigh);
        expect(quote.price).toBeGreaterThan(0);
      }
    });

    it('updatedAt es ISO 8601 y no es posterior a "ahora"', async () => {
      for (const quote of await provider.getQuotes(SYMBOLS)) {
        expect(new Date(quote.updatedAt).toISOString()).toBe(quote.updatedAt);
        expect(Date.parse(quote.updatedAt)).toBeLessThanOrEqual(Date.parse(iso));
      }
    });
  });

  it('con el mercado cerrado, updatedAt es el cierre de la última sesión', async () => {
    const [stock] = await providerAt('2026-11-28T17:00:00Z').getQuotes(['AAPL']); // sábado
    expect(stock!.updatedAt).toBe('2026-11-27T21:00:00.000Z'); // 16:00 NY del viernes
    const [open] = await providerAt(MONDAY_OPEN).getQuotes(['AAPL']);
    expect(open!.updatedAt).toBe('2026-11-30T15:28:30.000Z');
  });

  it('el lunes a media sesión previousClose es el cierre del viernes (acciones y forex) o del domingo (cripto)', async () => {
    const provider = providerAt(MONDAY_OPEN);
    const lastBar = async (symbol: string, y: number, m: number, d: number) => {
      const candles = await provider.getCandles(symbol, '1d', {
        from: new Date(Date.UTC(y, m, d)),
        to: new Date(Date.UTC(y, m, d)),
      });
      return candles[0]!;
    };
    const [aapl, eur, btc] = await provider.getQuotes(['AAPL', 'EUR/USD', 'BTC/USD']);
    expect(aapl!.previousClose).toBe((await lastBar('AAPL', 2026, 10, 27)).close);
    expect(eur!.previousClose).toBe((await lastBar('EUR/USD', 2026, 10, 27)).close);
    expect(btc!.previousClose).toBe((await lastBar('BTC/USD', 2026, 10, 29)).close);
  });

  it('devuelve las cotizaciones en el orden pedido', async () => {
    const quotes = await providerAt(MONDAY_OPEN).getQuotes(['BTC/USD', 'AAPL', 'EUR/USD']);
    expect(quotes.map((q) => q.symbol)).toEqual(['BTC/USD', 'AAPL', 'EUR/USD']);
  });

  it('normaliza los símbolos, quita repetidos y omite los que no existen', async () => {
    const quotes = await providerAt(MONDAY_OPEN).getQuotes([
      ' aapl ',
      'AAPL',
      'eur/usd',
      'NOEXISTE',
      '../x',
      '',
    ]);
    expect(quotes.map((q) => q.symbol)).toEqual(['AAPL', 'EUR/USD']);
    expect(await providerAt(MONDAY_OPEN).getQuotes([])).toEqual([]);
  });

  it('las divisas y la cripto tienen volumen 0 y las acciones, volumen positivo', async () => {
    const quotes = await providerAt(MONDAY_OPEN).getQuotes(SYMBOLS);
    for (const quote of quotes) {
      if (STOCK_LIKE.includes(quote.symbol)) expect(quote.volume).toBeGreaterThan(0);
      else expect(quote.volume).toBe(0);
    }
  });

  it('el precio cambia con el tiempo (no es constante)', async () => {
    const prices = new Set<number>();
    for (let minute = 0; minute < 30; minute++) {
      const provider = new MockMarketDataProvider({
        now: () => Date.parse('2026-11-30T15:00:00Z') + minute * 60_000,
      });
      prices.add((await provider.getQuotes(['AAPL']))[0]!.price);
    }
    expect(prices.size).toBeGreaterThan(15);
  });
});

describe('MockMarketDataProvider.getCandles: parámetros', () => {
  const provider = providerAt(MONDAY_OPEN);

  it('limit devuelve las N velas más recientes, en orden ascendente', async () => {
    const all = await provider.getCandles('BTC/USD', '1m', { limit: 20 });
    const some = await provider.getCandles('BTC/USD', '1m', { limit: 5 });
    expect(some).toHaveLength(5);
    expect(some).toEqual(all.slice(-5));
  });

  it('sin limit devuelve 500 velas; con from, todo el rango hasta 5000', async () => {
    expect(await provider.getCandles('BTC/USD', '1m')).toHaveLength(500);
    const ranged = await provider.getCandles('BTC/USD', '1m', {
      from: new Date('2026-11-01T00:00:00Z'),
    });
    expect(ranged).toHaveLength(CANDLES_MAX_LIMIT);
    const bounded = await provider.getCandles('BTC/USD', '1h', {
      from: new Date('2026-11-01T00:00:00Z'),
    });
    expect(bounded[0]!.time).toBe(Date.UTC(2026, 10, 1) / 1000);
  });

  it('limit se recorta a 5000', async () => {
    expect(await provider.getCandles('BTC/USD', '1m', { limit: 99_999 })).toHaveLength(5000);
  });

  it('from y to acotan el rango (inclusive) en intradía', async () => {
    const candles = await provider.getCandles('BTC/USD', '5m', {
      from: new Date('2026-11-29T10:00:00Z'),
      to: new Date('2026-11-29T11:00:00Z'),
    });
    expect(candles.map((c) => c.time)).toEqual(
      Array.from({ length: 13 }, (_, i) => Date.UTC(2026, 10, 29, 10, i * 5) / 1000),
    );
  });

  it('to en el pasado da las mismas velas que cuando era "ahora"', async () => {
    const then = providerAt('2026-11-20T18:00:00Z');
    const live = await then.getCandles('AAPL', '15m', { limit: 40 });
    const later = await provider.getCandles('AAPL', '15m', {
      to: new Date(live[live.length - 1]!.time * 1000),
      limit: 40,
    });
    expect(later.slice(0, -1)).toEqual(live.slice(0, -1));
    expect(later[later.length - 1]!.time).toBe(live[live.length - 1]!.time);
  });

  it('en velas diarias, from y to comparan por día', async () => {
    const candles = await provider.getCandles('AAPL', '1d', {
      from: new Date('2026-11-23T15:00:00Z'),
      to: new Date('2026-11-30T23:00:00Z'),
    });
    // `from` a mitad del lunes 23: en velas diarias se compara por día, así que ese día entra.
    expect(candles.map((c) => utcDate(c.time))).toEqual([
      '2026-11-23',
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-30',
    ]);
  });

  it('en velas diarias, to igual a las 00:00 UTC de la sesión incluye esa vela (también en acciones)', async () => {
    // Las 00:00 UTC del 27 de nov. son las 19:00 del 26 en Nueva York: aun así la vela del 27 entra.
    for (const symbol of ['AAPL', 'EUR/USD', 'BTC/USD']) {
      const candles = await provider.getCandles(symbol, '1d', {
        to: new Date('2026-11-27T00:00:00Z'),
        limit: 2,
      });
      expect(candles[candles.length - 1]!.time).toBe(sessionDateToUnix('2026-11-27'));
    }
    const weekly = await provider.getCandles('AAPL', '1w', {
      to: new Date('2026-11-23T00:00:00Z'),
      limit: 1,
    });
    expect(weekly[0]!.time).toBe(sessionDateToUnix('2026-11-23'));
  });

  it('un rango en el futuro o anterior a 2010 está vacío', async () => {
    expect(
      await provider.getCandles('AAPL', '1d', { from: new Date('2027-01-01T00:00:00Z') }),
    ).toEqual([]);
    expect(
      await provider.getCandles('AAPL', '1d', {
        from: new Date('1990-01-01T00:00:00Z'),
        to: new Date('1995-01-01T00:00:00Z'),
      }),
    ).toEqual([]);
  });

  it('nunca devuelve velas del futuro aunque to sea posterior a "ahora"', async () => {
    const candles = await provider.getCandles('BTC/USD', '1m', {
      to: new Date('2030-01-01T00:00:00Z'),
      limit: 10,
    });
    expect(candles[candles.length - 1]!.time).toBe(Date.UTC(2026, 10, 30, 15, 28) / 1000);
  });

  it('lanza not_found con un símbolo desconocido y normaliza los conocidos', async () => {
    await expect(provider.getCandles('NOEXISTE', '1d')).rejects.toMatchObject({
      code: 'not_found',
      retryable: false,
    });
    expect(await provider.getCandles('aapl', '1d', { limit: 1 })).toEqual(
      await provider.getCandles('AAPL', '1d', { limit: 1 }),
    );
  });

  it('lanza bad_request con parámetros inválidos', async () => {
    await expect(provider.getCandles('AAPL', '1d', { limit: 0 })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(provider.getCandles('AAPL', '1d', { limit: 2.5 })).rejects.toMatchObject({
      code: 'bad_request',
    });
    await expect(
      provider.getCandles('AAPL', '1d', { to: new Date('no es fecha') }),
    ).rejects.toMatchObject({ code: 'bad_request' });
  });

  it(
    'genera el máximo histórico de cada intervalo sin recalcular ningún día',
    // Es el test más pesado del paquete: la primera petición agrega 17 años de barras de 1m (unas
    // 1,7 millones) y con la máquina saturada puede pasar de los 5 s por defecto.
    { timeout: 30_000 },
    async () => {
      // Se mide el trabajo y no el tiempo: una aserción sobre el reloj falla en cuanto la máquina
      // va cargada, aunque el generador no haya cambiado. Cada día completo debe agregarse una
      // sola vez por instancia (la caché lo guarda) y pedir el mismo histórico en otro intervalo
      // no debe repetir ninguno.
      const aggregate = vi.spyOn(PriceModel.prototype, 'aggregate');
      const provider = providerAt(MONDAY_OPEN);
      const spec = MOCK_CATALOG.find((s) => s.symbol === 'AAPL')!;
      const now = Date.parse(MONDAY_OPEN) / 1000;

      // La mensual va primero: es la que parte de cero y agrega más barras por vela.
      const monthly = await provider.getCandles('AAPL', '1M', { limit: 5000 });
      const weekly = await provider.getCandles('AAPL', '1w', { limit: 5000 });
      const daily = await provider.getCandles('AAPL', '1d', { limit: 5000 });

      // Es el histórico entero (desde el 1 ene. 2010) y no una serie recortada por el límite.
      expect(daily.length).toBeLessThan(5000);
      expect(daily[0]!.time).toBe(sessionDateToUnix('2010-01-01'));
      expect(monthly[0]!.time).toBe(sessionDateToUnix('2010-01-01'));
      expect(weekly.length).toBeGreaterThan(100);
      // Y cumple los invariantes de siempre en toda su extensión.
      for (const candles of [daily, weekly, monthly]) expectValidCandles(candles, spec, now);

      // Las sesiones completas de acciones duran 390 minutos. Ninguna se agrega dos veces y están
      // todas menos la de hoy, que está en curso, no se guarda y se recalcula en cada petición.
      const calls = aggregate.mock.calls;
      const fullDays = calls.filter(([from, to]) => to - from === 390).map(([from]) => from);
      expect(new Set(fullDays).size).toBe(fullDays.length);
      expect(fullDays).toHaveLength(daily.length - 1);
      expect(calls.length - fullDays.length).toBe(3);
    },
  );
});

describe('MockMarketDataProvider: ETF irlandeses (solo velas diarias)', () => {
  const dateOf = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 10);

  it('están en el catálogo con su ISIN, bolsa, MIC y divisa', async () => {
    const instruments = await providerAt(MONDAY_OPEN).listInstruments();
    const irish = instruments.filter((i) => i.country === 'Ireland');

    expect(irish.map((i) => i.symbol)).toEqual([
      'CSPX.L',
      'VUAA.L',
      'VUSA.L',
      'IWDA.L',
      'EQQQ.L',
      'CNDX.L',
      'VWRA.L',
      'EXUS.DE',
    ]);
    expect(irish.every((i) => i.type === 'etf' && /^IE[A-Z0-9]{10}$/.test(i.isin ?? ''))).toBe(
      true,
    );
    expect(irish[0]).toEqual({
      symbol: 'CSPX.L',
      name: 'iShares Core S&P 500 UCITS ETF USD (Acc)',
      exchange: 'LSE',
      type: 'etf',
      currency: 'USD',
      country: 'Ireland',
      isin: 'IE00B5BMR087',
      micCode: 'XLON',
    });
    const by = new Map(irish.map((i) => [i.symbol, i]));
    expect(by.get('EQQQ.L')?.currency).toBe('GBX');
    expect(by.get('VUSA.L')?.currency).toBe('GBP');
    expect(by.get('EXUS.DE')).toMatchObject({
      exchange: 'XETRA',
      micCode: 'XETR',
      currency: 'EUR',
      isin: 'IE0006WW1TQ4',
    });
  });

  it('los precios base son realistas (CSPX unos 786 USD, EQQQ unos 50 000 GBX, EXUS unos 40,5 EUR)', async () => {
    const provider = providerAt('2026-11-30T22:00:00Z');
    const price = async (symbol: string) => (await provider.getQuotes([symbol]))[0]!.price;
    expect(await price('CSPX.L')).toBeGreaterThan(600);
    expect(await price('CSPX.L')).toBeLessThan(1000);
    expect(await price('EQQQ.L')).toBeGreaterThan(35_000);
    expect(await price('EQQQ.L')).toBeLessThan(70_000);
    expect(await price('EXUS.DE')).toBeGreaterThan(30);
    expect(await price('EXUS.DE')).toBeLessThan(60);
  });

  it.each(IRISH_SYMBOLS)(
    '%s: el intradía falla con plan, igual que con el proveedor real',
    async (symbol) => {
      const provider = providerAt(MONDAY_OPEN);
      for (const tf of ['1m', '5m', '15m', '30m', '1h', '4h'] as const) {
        const error = await provider.getCandles(symbol, tf).catch((e: unknown) => e);
        expect(error).toMatchObject({ code: 'plan', retryable: false });
        expect((error as Error).message).toMatch(/solo hay velas diarias/i);
      }
      expect(supportsIntraday(symbol)).toBe(false);
    },
  );

  it('las velas diarias solo existen en días laborables y llevan la fecha de la sesión', async () => {
    const candles = await providerAt('2026-11-30T22:00:00Z').getCandles('CSPX.L', '1d', {
      limit: 300,
    });
    for (const c of candles) {
      expect(c.time % 86400).toBe(0);
      expect([0, 6]).not.toContain(utcWeekday(c.time));
    }
    for (let i = 1; i < candles.length; i++) {
      const gapDays = (candles[i]!.time - candles[i - 1]!.time) / 86400;
      expect(gapDays).toBe(utcWeekday(candles[i]!.time) === 1 ? 3 : 1);
    }
  });

  it('la vela del día aparece al cerrar la sesión (16:30 UTC) y no antes', async () => {
    const lastDay = async (iso: string) =>
      dateOf((await providerAt(iso).getCandles('CSPX.L', '1d', { limit: 1 }))[0]!.time);
    expect(await lastDay('2026-11-30T15:28:30Z')).toBe('2026-11-27'); // el lunes aún no cerró
    expect(await lastDay('2026-11-30T16:29:59Z')).toBe('2026-11-27');
    expect(await lastDay('2026-11-30T16:30:00Z')).toBe('2026-11-30');
    expect(await lastDay('2026-11-30T23:59:59Z')).toBe('2026-11-30');
    expect(await lastDay('2026-11-28T12:00:00Z')).toBe('2026-11-27'); // sábado
    expect(await lastDay('2026-11-29T12:00:00Z')).toBe('2026-11-27'); // domingo
  });

  it.each([
    ['sesión abierta', MONDAY_OPEN],
    ['tras el cierre', '2026-11-30T22:00:00Z'],
    ['sábado', '2026-11-28T12:00:00Z'],
    ['verano', '2026-07-15T10:00:00Z'],
  ])('la cotización se deriva de las dos últimas velas diarias (%s)', async (_name, iso) => {
    const provider = providerAt(iso);
    for (const symbol of IRISH_SYMBOLS) {
      const [quote] = await provider.getQuotes([symbol]);
      const [previous, last] = await provider.getCandles(symbol, '1d', { limit: 2 });
      expect(quote).toBeDefined();
      expect(quote!.price).toBe(last!.close);
      expect(quote!.previousClose).toBe(previous!.close);
      expect(quote!.dayHigh).toBe(last!.high);
      expect(quote!.dayLow).toBe(last!.low);
      expect(quote!.volume).toBe(last!.volume);
      expect(quote!.change).toBeCloseTo(last!.close - previous!.close, 2);
      expect(quote!.changePercent).toBeCloseTo((quote!.change / previous!.close) * 100, 3);
      // `updatedAt` es la fecha de la última sesión, a las 00:00 UTC.
      expect(quote!.updatedAt).toBe(`${dateOf(last!.time)}T00:00:00.000Z`);
      expect(Date.parse(quote!.updatedAt)).toBeLessThanOrEqual(Date.parse(iso));
    }
  });

  it('las velas semanales y mensuales agregan las diarias (lunes y día 1)', async () => {
    const provider = providerAt('2026-11-30T22:00:00Z');
    const daily = await provider.getCandles('IWDA.L', '1d', { limit: 400 });
    const weekly = await provider.getCandles('IWDA.L', '1w', { limit: 20 });
    for (const bar of weekly) {
      expect(utcWeekday(bar.time)).toBe(1);
      const members = daily.filter((d) => d.time >= bar.time && d.time < bar.time + 7 * 86400);
      expect(pick(bar)).toEqual(merge(members));
    }
    const monthly = await provider.getCandles('IWDA.L', '1M', { limit: 12 });
    for (const bar of monthly) {
      expect(dateOf(bar.time).endsWith('-01')).toBe(true);
      const start = new Date(bar.time * 1000);
      const end = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1) / 1000;
      const members = daily.filter((d) => d.time >= bar.time && d.time < end);
      expect(pick(bar)).toEqual(merge(members));
    }
  });

  it('las velas son deterministas y las ya cerradas no cambian con el tiempo', async () => {
    const earlier = providerAt('2026-11-30T22:00:00Z');
    const later = providerAt('2026-12-18T22:00:00Z');
    const past = await earlier.getCandles('CSPX.L', '1d', { limit: 60 });
    expect(past).toEqual(
      await providerAt('2026-11-30T22:00:00Z').getCandles('CSPX.L', '1d', { limit: 60 }),
    );
    const again = await later.getCandles('CSPX.L', '1d', {
      from: new Date(past[0]!.time * 1000),
      to: new Date(past[past.length - 1]!.time * 1000),
      limit: 60,
    });
    expect(again).toEqual(past);
  });

  it('OHLC coherente, precios > 0 y volumen entero > 0', async () => {
    const provider = providerAt('2026-11-30T22:00:00Z');
    // 60 diarias son 12 semanas (las 12 semanales salen de la caché de días) y 6 meses bastan: el
    // bloque de invariantes ya revisa estos ocho símbolos con una serie más larga.
    const limits = { '1d': 60, '1w': 12, '1M': 6 } as const;
    for (const symbol of IRISH_SYMBOLS) {
      for (const tf of ['1d', '1w', '1M'] as const) {
        const candles = await provider.getCandles(symbol, tf, { limit: limits[tf] });
        expect(candles).toHaveLength(limits[tf]);
        for (const c of candles) {
          expect(c.low).toBeGreaterThan(0);
          expect(c.low).toBeLessThanOrEqual(Math.min(c.open, c.close));
          expect(Math.max(c.open, c.close)).toBeLessThanOrEqual(c.high);
          expect(Number.isInteger(c.volume)).toBe(true);
          expect(c.volume).toBeGreaterThan(0);
        }
      }
    }
  });

  it('un símbolo irlandés se mezcla con los demás en getQuotes, en el orden pedido', async () => {
    const quotes = await providerAt(MONDAY_OPEN).getQuotes([
      'cspx.l',
      'AAPL',
      'EXUS.DE',
      'BTC/USD',
    ]);
    expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L', 'AAPL', 'EXUS.DE', 'BTC/USD']);
  });

  it('se encuentran por símbolo y por nombre', async () => {
    const provider = providerAt(MONDAY_OPEN);
    expect((await provider.searchInstruments('cspx'))[0]).toMatchObject({
      symbol: 'CSPX.L',
      exchange: 'LSE',
      micCode: 'XLON',
    });
    expect((await provider.searchInstruments('nasdaq')).map((r) => r.symbol)).toEqual([
      'EQQQ.L',
      'CNDX.L',
    ]);
  });

  it('to igual a las 00:00 UTC de una sesión incluye esa vela', async () => {
    const [candle] = await providerAt('2026-11-30T22:00:00Z').getCandles('CSPX.L', '1d', {
      to: new Date('2026-11-27T00:00:00Z'),
      limit: 1,
    });
    expect(candle!.time).toBe(sessionDateToUnix('2026-11-27'));
  });
});
