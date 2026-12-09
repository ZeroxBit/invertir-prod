import type { Candle, Instrument, InstrumentSummary, Quote } from '@invertir/shared';
import { describe, expect, it, vi } from 'vitest';

import {
  AlphaVantageProvider,
  IRISH_ETFS,
  MarketDataError,
  MockMarketDataProvider,
  RoutingMarketDataProvider,
  type MarketDataProvider,
} from '../src';
import {
  TEST_API_KEY,
  createFakeClock,
  createFetchStub,
  failureOf,
  fixture,
  jsonResponse,
} from './helpers';

const quote = (symbol: string, price: number): Quote => ({
  symbol,
  price,
  change: 0,
  changePercent: 0,
  volume: 0,
  previousClose: price,
  dayHigh: price,
  dayLow: price,
  updatedAt: '2026-11-30T00:00:00.000Z',
});

const instrument = (symbol: string): Instrument => ({
  symbol,
  name: `Nombre de ${symbol}`,
  exchange: 'X',
  type: 'stock',
  currency: 'USD',
});

const result = (symbol: string): InstrumentSummary => ({
  symbol,
  name: `Nombre de ${symbol}`,
  exchange: 'X',
  type: 'stock',
  currency: 'USD',
});

/** Proveedor falso: registra las llamadas y cotiza todo al precio indicado. */
function fake(name: string, price: number) {
  return {
    name,
    listInstruments: vi.fn<MarketDataProvider['listInstruments']>(async () => []),
    searchInstruments: vi.fn<MarketDataProvider['searchInstruments']>(async () => []),
    getQuotes: vi.fn<MarketDataProvider['getQuotes']>(async (symbols) =>
      symbols.map((s) => quote(s, price)),
    ),
    getCandles: vi.fn<MarketDataProvider['getCandles']>(async () => [] as Candle[]),
  };
}

const IRISH_SYMBOLS = IRISH_ETFS.map((e) => e.instrument.symbol);

describe('RoutingMarketDataProvider', () => {
  it('se llama live', () => {
    expect(new RoutingMarketDataProvider({ primary: fake('td', 1) }).name).toBe('live');
  });

  describe('listInstruments', () => {
    it('une el catálogo principal y la lista curada', async () => {
      const primary = fake('td', 1);
      const irish = fake('av', 2);
      primary.listInstruments.mockResolvedValue([instrument('AAPL'), instrument('SPY')]);
      irish.listInstruments.mockResolvedValue(IRISH_ETFS.map((e) => ({ ...e.instrument })));

      const list = await new RoutingMarketDataProvider({ primary, irish }).listInstruments();

      expect(list.map((i) => i.symbol)).toEqual(['AAPL', 'SPY', ...IRISH_SYMBOLS]);
    });

    it('sin proveedor irlandés los valores irlandeses no aparecen en el catálogo', async () => {
      const primary = fake('td', 1);
      primary.listInstruments.mockResolvedValue([
        instrument('AAPL'),
        instrument('CSPX.L'), // un proveedor principal nunca debe colar un valor irlandés
      ]);
      const list = await new RoutingMarketDataProvider({ primary }).listInstruments();
      expect(list.map((i) => i.symbol)).toEqual(['AAPL']);
    });

    it('no repite símbolos', async () => {
      const primary = fake('td', 1);
      const irish = fake('av', 2);
      primary.listInstruments.mockResolvedValue([instrument('AAPL'), instrument('AAPL')]);
      irish.listInstruments.mockResolvedValue([instrument('CSPX.L'), instrument('CSPX.L')]);
      const list = await new RoutingMarketDataProvider({ primary, irish }).listInstruments();
      expect(list.map((i) => i.symbol)).toEqual(['AAPL', 'CSPX.L']);
    });
  });

  describe('searchInstruments', () => {
    it('pone primero los irlandeses que coinciden exactamente (símbolo completo o sin bolsa)', async () => {
      const primary = fake('td', 1);
      const irish = fake('av', 2);
      primary.searchInstruments.mockResolvedValue([result('CSP'), result('CSPX')]);
      irish.searchInstruments.mockResolvedValue([result('IWDA.L'), result('CSPX.L')]);
      const router = new RoutingMarketDataProvider({ primary, irish });

      // "CSPX" coincide exactamente con CSPX.L (sin la bolsa); IWDA.L solo es parcial.
      expect((await router.searchInstruments('cspx')).map((r) => r.symbol)).toEqual([
        'CSPX.L',
        'CSP',
        'CSPX',
        'IWDA.L',
      ]);
      // Con el símbolo completo.
      irish.searchInstruments.mockResolvedValue([result('EXUS.DE'), result('EXUS.AS')]);
      primary.searchInstruments.mockResolvedValue([result('EXU')]);
      expect((await router.searchInstruments('exus.de')).map((r) => r.symbol)).toEqual([
        'EXUS.DE',
        'EXU',
        'EXUS.AS',
      ]);
    });

    it('sin coincidencia exacta, primero los del proveedor principal', async () => {
      const primary = fake('td', 1);
      const irish = fake('av', 2);
      primary.searchInstruments.mockResolvedValue([result('SPY'), result('SPYG')]);
      irish.searchInstruments.mockResolvedValue([result('VUSA.L'), result('VUAA.L')]);
      const router = new RoutingMarketDataProvider({ primary, irish });
      expect((await router.searchInstruments('s&p')).map((r) => r.symbol)).toEqual([
        'SPY',
        'SPYG',
        'VUSA.L',
        'VUAA.L',
      ]);
    });

    it('aplica el límite al resultado unido y lo pasa a los dos proveedores', async () => {
      const primary = fake('td', 1);
      const irish = fake('av', 2);
      primary.searchInstruments.mockResolvedValue([result('A'), result('B'), result('C')]);
      irish.searchInstruments.mockResolvedValue([result('CSPX.L')]);
      const router = new RoutingMarketDataProvider({ primary, irish });
      expect((await router.searchInstruments('cspx', 2)).map((r) => r.symbol)).toEqual([
        'CSPX.L',
        'A',
      ]);
      expect(primary.searchInstruments).toHaveBeenCalledWith('cspx', 2);
      expect(irish.searchInstruments).toHaveBeenCalledWith('cspx', 2);
    });

    it('sin proveedor irlandés solo devuelve el principal, sin valores irlandeses', async () => {
      const primary = fake('td', 1);
      primary.searchInstruments.mockResolvedValue([result('AAPL'), result('CSPX.L')]);
      const router = new RoutingMarketDataProvider({ primary });
      expect((await router.searchInstruments('cspx')).map((r) => r.symbol)).toEqual(['AAPL']);
    });
  });

  describe('getQuotes', () => {
    it('reparte por proveedor y conserva el orden pedido', async () => {
      const primary = fake('td', 100);
      const irish = fake('av', 200);
      const router = new RoutingMarketDataProvider({ primary, irish });

      const quotes = await router.getQuotes(['CSPX.L', 'AAPL', 'EXUS.DE', 'MSFT', 'eur/usd']);

      expect(quotes.map((q) => [q.symbol, q.price])).toEqual([
        ['CSPX.L', 200],
        ['AAPL', 100],
        ['EXUS.DE', 200],
        ['MSFT', 100],
        ['EUR/USD', 100],
      ]);
      expect(primary.getQuotes).toHaveBeenCalledTimes(1);
      expect(primary.getQuotes).toHaveBeenCalledWith(['AAPL', 'MSFT', 'EUR/USD']);
      expect(irish.getQuotes).toHaveBeenCalledTimes(1);
      expect(irish.getQuotes).toHaveBeenCalledWith(['CSPX.L', 'EXUS.DE']);
    });

    it('no llama al proveedor al que no le toca ningún símbolo', async () => {
      const primary = fake('td', 100);
      const irish = fake('av', 200);
      const router = new RoutingMarketDataProvider({ primary, irish });

      await router.getQuotes(['AAPL']);
      expect(irish.getQuotes).not.toHaveBeenCalled();
      await router.getQuotes(['CSPX.L']);
      expect(primary.getQuotes).toHaveBeenCalledTimes(1);
      expect(await router.getQuotes([])).toEqual([]);
      expect(primary.getQuotes).toHaveBeenCalledTimes(1);
    });

    it('normaliza y quita los símbolos repetidos o inválidos', async () => {
      const primary = fake('td', 100);
      const irish = fake('av', 200);
      const router = new RoutingMarketDataProvider({ primary, irish });
      const quotes = await router.getQuotes(['aapl', 'AAPL', ' cspx.l', 'CSPX.L', '../x']);
      expect(quotes.map((q) => q.symbol)).toEqual(['AAPL', 'CSPX.L']);
      expect(primary.getQuotes).toHaveBeenCalledWith(['AAPL']);
    });

    it('omite lo que el proveedor no devuelve (símbolos inexistentes)', async () => {
      const primary = fake('td', 100);
      primary.getQuotes.mockResolvedValue([quote('MSFT', 5)]);
      const router = new RoutingMarketDataProvider({ primary, irish: fake('av', 200) });
      expect((await router.getQuotes(['ZZZZ', 'MSFT', 'CSPX.L'])).map((q) => q.symbol)).toEqual([
        'MSFT',
        'CSPX.L',
      ]);
    });

    it('sin proveedor irlandés omite los valores irlandeses', async () => {
      const primary = fake('td', 100);
      const router = new RoutingMarketDataProvider({ primary });

      const quotes = await router.getQuotes(['CSPX.L', 'AAPL', 'EXUS.DE']);

      expect(quotes.map((q) => q.symbol)).toEqual(['AAPL']);
      // Los irlandeses no se mandan al proveedor principal.
      expect(primary.getQuotes).toHaveBeenCalledWith(['AAPL']);
      expect(await router.getQuotes(['CSPX.L'])).toEqual([]);
      expect(primary.getQuotes).toHaveBeenCalledTimes(1);
    });

    describe('cuando un proveedor falla', () => {
      it('si falla el irlandés, devuelve las cotizaciones del principal y avisa con onError', async () => {
        const primary = fake('td', 100);
        const irish = fake('av', 200);
        const failure = new MarketDataError('budget_exhausted', 'cupo diario agotado');
        irish.getQuotes.mockRejectedValue(failure);
        const onError = vi.fn();
        const router = new RoutingMarketDataProvider({ primary, irish, onError });

        const quotes = await router.getQuotes(['AAPL', 'CSPX.L', 'MSFT', 'VUAA.L']);

        expect(quotes.map((q) => [q.symbol, q.price])).toEqual([
          ['AAPL', 100],
          ['MSFT', 100],
        ]);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(failure, {
          provider: 'av',
          symbols: ['CSPX.L', 'VUAA.L'],
        });
        expect(primary.getQuotes).toHaveBeenCalledTimes(1);
      });

      it('si falla el principal, devuelve las cotizaciones del irlandés y avisa con onError', async () => {
        const primary = fake('td', 100);
        const irish = fake('av', 200);
        const failure = new MarketDataError('rate_limit', 'límite');
        primary.getQuotes.mockRejectedValue(failure);
        const onError = vi.fn();
        const router = new RoutingMarketDataProvider({ primary, irish, onError });

        const quotes = await router.getQuotes(['AAPL', 'CSPX.L']);

        expect(quotes.map((q) => [q.symbol, q.price])).toEqual([['CSPX.L', 200]]);
        expect(onError).toHaveBeenCalledWith(failure, { provider: 'td', symbols: ['AAPL'] });
      });

      it('si fallan los dos, lanza el error del principal y avisa del otro', async () => {
        const primary = fake('td', 100);
        const irish = fake('av', 200);
        const primaryFailure = new MarketDataError('rate_limit', 'límite');
        const irishFailure = new MarketDataError('network', 'red');
        primary.getQuotes.mockRejectedValue(primaryFailure);
        irish.getQuotes.mockRejectedValue(irishFailure);
        const onError = vi.fn();
        const router = new RoutingMarketDataProvider({ primary, irish, onError });

        expect(await failureOf(() => router.getQuotes(['AAPL', 'CSPX.L']))).toBe(primaryFailure);
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError).toHaveBeenCalledWith(irishFailure, { provider: 'av', symbols: ['CSPX.L'] });
      });

      it('si solo se consultó un proveedor y falla, lanza su error (no hay nada que devolver)', async () => {
        const primary = fake('td', 100);
        const irish = fake('av', 200);
        const failure = new MarketDataError('budget_exhausted', 'cupo');
        irish.getQuotes.mockRejectedValue(failure);
        const onError = vi.fn();
        const router = new RoutingMarketDataProvider({ primary, irish, onError });

        expect(await failureOf(() => router.getQuotes(['CSPX.L']))).toBe(failure);
        expect(onError).not.toHaveBeenCalled();
        expect(primary.getQuotes).not.toHaveBeenCalled();
      });

      it('sin fallos no llama a onError', async () => {
        const onError = vi.fn();
        const router = new RoutingMarketDataProvider({
          primary: fake('td', 100),
          irish: fake('av', 200),
          onError,
        });
        await router.getQuotes(['AAPL', 'CSPX.L']);
        expect(onError).not.toHaveBeenCalled();
      });

      it('un onError que lanza una excepción no rompe las cotizaciones obtenidas', async () => {
        const irish = fake('av', 200);
        irish.getQuotes.mockRejectedValue(new MarketDataError('network', 'red'));
        const router = new RoutingMarketDataProvider({
          primary: fake('td', 100),
          irish,
          onError: () => {
            throw new Error('fallo del manejador');
          },
        });
        expect((await router.getQuotes(['AAPL', 'CSPX.L'])).map((q) => q.symbol)).toEqual(['AAPL']);
      });

      it('por defecto avisa con console.warn, con el proveedor y el código, sin datos sensibles', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
          const irish = fake('av', 200);
          irish.getQuotes.mockRejectedValue(new MarketDataError('budget_exhausted', 'cupo diario'));
          const router = new RoutingMarketDataProvider({ primary: fake('td', 100), irish });
          await router.getQuotes(['AAPL', 'CSPX.L']);

          expect(warn).toHaveBeenCalledTimes(1);
          const message = String(warn.mock.calls[0]?.[0]);
          expect(message).toContain('av');
          expect(message).toContain('budget_exhausted');
          expect(message).toContain('1 cotización');

          // De un error inesperado solo se muestra el tipo, nunca su mensaje.
          warn.mockClear();
          irish.getQuotes.mockRejectedValue(new TypeError(`fallo con ${TEST_API_KEY}`));
          await router.getQuotes(['AAPL', 'CSPX.L']);
          const other = String(warn.mock.calls[0]?.[0]);
          expect(other).toContain('TypeError');
          expect(other).not.toContain(TEST_API_KEY);
        } finally {
          warn.mockRestore();
        }
      });

      it('getCandles sigue propagando el error de su único proveedor', async () => {
        const irish = fake('av', 200);
        const failure = new MarketDataError('budget_exhausted', 'cupo');
        irish.getCandles.mockRejectedValue(failure);
        const onError = vi.fn();
        const router = new RoutingMarketDataProvider({ primary: fake('td', 100), irish, onError });
        expect(await failureOf(() => router.getCandles('CSPX.L', '1d'))).toBe(failure);
        expect(onError).not.toHaveBeenCalled();
      });
    });
  });

  describe('getCandles', () => {
    it('enruta cada símbolo a su proveedor con los mismos argumentos', async () => {
      const primary = fake('td', 1);
      const irish = fake('av', 2);
      const router = new RoutingMarketDataProvider({ primary, irish });
      const opts = { limit: 5, from: new Date('2026-01-01T00:00:00Z') };

      await router.getCandles('AAPL', '1d', opts);
      await router.getCandles('btc/usd', '5m');
      await router.getCandles('IWDA.L', '1w', opts);

      expect(primary.getCandles.mock.calls).toEqual([
        ['AAPL', '1d', opts],
        ['btc/usd', '5m', undefined],
      ]);
      expect(irish.getCandles.mock.calls).toEqual([['IWDA.L', '1w', opts]]);
    });

    it('devuelve lo que devuelve el proveedor', async () => {
      const candle: Candle = { time: 1, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 };
      const irish = fake('av', 2);
      irish.getCandles.mockResolvedValue([candle]);
      const router = new RoutingMarketDataProvider({ primary: fake('td', 1), irish });
      expect(await router.getCandles('CSPX.L', '1d')).toEqual([candle]);
    });

    it('sin proveedor irlandés los valores irlandeses fallan con not_found y no van al principal', async () => {
      const primary = fake('td', 1);
      const router = new RoutingMarketDataProvider({ primary });
      expect(await failureOf(() => router.getCandles('CSPX.L', '1d'))).toMatchObject({
        code: 'not_found',
        retryable: false,
      });
      expect(primary.getCandles).not.toHaveBeenCalled();
    });

    it('el intradía de un valor irlandés lo rechaza el proveedor irlandés con plan', async () => {
      const clock = createFakeClock('2026-11-30T15:00:00Z');
      const stub = createFetchStub(() => jsonResponse(fixture('daily_cspx', 'alphavantage')));
      const irish = new AlphaVantageProvider({
        apiKey: TEST_API_KEY,
        fetch: stub.fetch,
        now: clock.now,
        sleep: clock.sleep,
      });
      const router = new RoutingMarketDataProvider({ primary: fake('td', 1), irish });

      expect(await failureOf(() => router.getCandles('CSPX.L', '5m'))).toMatchObject({
        code: 'plan',
      });
      expect(stub.calls).toHaveLength(0);
      expect(await router.getCandles('CSPX.L', '1d')).toHaveLength(100);
    });
  });

  describe('con los proveedores mock', () => {
    const now = () => Date.parse('2026-11-30T22:00:00Z');
    const router = new RoutingMarketDataProvider({
      primary: new MockMarketDataProvider({ now }),
      irish: new MockMarketDataProvider({ now }),
    });

    it('mezcla cotizaciones de ambos en el orden pedido', async () => {
      const quotes = await router.getQuotes(['CSPX.L', 'AAPL', 'EXUS.DE', 'EUR/USD']);
      expect(quotes.map((q) => q.symbol)).toEqual(['CSPX.L', 'AAPL', 'EXUS.DE', 'EUR/USD']);
    });

    it('el catálogo no tiene símbolos repetidos y la búsqueda pone primero el irlandés exacto', async () => {
      const symbols = (await router.listInstruments()).map((i) => i.symbol);
      expect(new Set(symbols).size).toBe(symbols.length);
      expect(symbols).toContain('AAPL');
      expect(symbols).toContain('CSPX.L');
      // Con mocks, el principal también devuelve los irlandeses, pero se descartan: mandan los del irlandés.
      expect((await router.searchInstruments('cspx'))[0]?.symbol).toBe('CSPX.L');
    });
  });
});
