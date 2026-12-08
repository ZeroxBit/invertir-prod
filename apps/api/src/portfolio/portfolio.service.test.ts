import { MAX_OPEN_POSITIONS, type InstrumentSummary, type Quote } from '@invertir/shared';
import type { DailyClose, LedgerInstrument } from '@invertir/portfolio';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useTimeZone } from '../common/time-zone.test-utils';
import type { MarketDataKindService } from '../market-data/market-data-kind.service';
import type { QuoteIntervalService } from '../market-data/quote-interval.service';
import type { QuoteReaderService } from '../market-data/quote-reader.service';
import type { LedgerRow } from './ledger.types';
import type {
  FxPairInstrument,
  LastClose,
  LedgerSnapshot,
  PortfolioRepository,
} from './portfolio.repository';
import { PortfolioService } from './portfolio.service';

/** 12:00 UTC del 1 de abril: en UTC-5 son las 07:00 del mismo día. */
const NOW = new Date('2026-04-01T12:00:00.000Z');

const summary = (symbol: string, currency = 'USD', type: InstrumentSummary['type'] = 'stock') =>
  ({
    symbol,
    name: `${symbol} Inc.`,
    exchange: 'NASDAQ',
    type,
    currency,
    micCode: 'XNGS',
  }) as InstrumentSummary;

const instrument = (id: number, symbol: string, currency = 'USD'): LedgerInstrument => ({
  id,
  summary: summary(symbol, currency, symbol.includes('.') ? 'etf' : 'stock'),
  industry: null,
});

const buy = (
  id: number,
  instrumentId: number,
  date: string,
  quantity: string,
  price: string,
  fxRate: string | null = null,
): LedgerRow => ({
  id,
  instrumentId,
  type: 'buy',
  date,
  quantity,
  price,
  amount: null,
  fee: '0',
  splitFrom: null,
  splitTo: null,
  fxRate,
});

const quote = (symbol: string, price: number, updatedAt = '2026-04-01T15:00:00.000Z'): Quote => ({
  symbol,
  price,
  change: 0,
  changePercent: 0,
  volume: 0,
  previousClose: price,
  dayHigh: price,
  dayLow: price,
  updatedAt,
});

const closes = (...pairs: Array<[string, number]>): DailyClose[] =>
  pairs.map(([date, close]) => ({ date, close }));

describe('PortfolioService', () => {
  // "Hoy" es el de la zona horaria del sistema: el equipo del usuario está en UTC-5.
  useTimeZone('America/Bogota');

  const loadLedger = vi.fn<PortfolioRepository['loadLedger']>();
  const findFxInstruments = vi.fn<PortfolioRepository['findFxInstruments']>();
  const findDailyCloses = vi.fn<PortfolioRepository['findDailyCloses']>();
  const findLastCloses = vi.fn<PortfolioRepository['findLastCloses']>();
  const readMany = vi.fn<QuoteReaderService['readMany']>();
  const readKind = vi.fn<MarketDataKindService['read']>();
  const readInterval = vi.fn<QuoteIntervalService['read']>();
  let service: PortfolioService;

  /** El libro y las cotizaciones que lee el servicio. */
  function givenLedger(snapshot: LedgerSnapshot, quotes: Quote[] = []) {
    loadLedger.mockResolvedValue(snapshot);
    readMany.mockImplementation((symbols) =>
      Promise.resolve(
        new Map(quotes.filter((q) => symbols.includes(q.symbol)).map((q) => [q.symbol, q])),
      ),
    );
  }

  beforeEach(() => {
    for (const mock of [
      loadLedger,
      findFxInstruments,
      findDailyCloses,
      findLastCloses,
      readMany,
      readKind,
      readInterval,
    ]) {
      mock.mockReset();
    }
    findFxInstruments.mockResolvedValue([]);
    findDailyCloses.mockResolvedValue(new Map());
    findLastCloses.mockResolvedValue(new Map());
    readKind.mockResolvedValue('real');
    readInterval.mockResolvedValue(60);
    givenLedger({ rows: [], instruments: [] });
    service = new PortfolioService(
      {
        loadLedger,
        findFxInstruments,
        findDailyCloses,
        findLastCloses,
      } as unknown as PortfolioRepository,
      { readMany } as unknown as QuoteReaderService,
      { read: readKind } as unknown as MarketDataKindService,
      { read: readInterval } as unknown as QuoteIntervalService,
      () => NOW,
    );
  });

  describe('getPortfolio', () => {
    it('vacío: totales en cero, sin consultar velas ni tipos de cambio, con los metadatos', async () => {
      const response = await service.getPortfolio();

      expect(response).toMatchObject({
        currency: 'USD',
        positions: [],
        closedPositions: [],
        fxRates: [],
        warnings: [],
        marketDataKind: 'real',
        quoteIntervalSeconds: 60,
        maxOpenPositions: MAX_OPEN_POSITIONS,
      });
      expect(response.totals.value).toBe(0);
      expect(findDailyCloses).not.toHaveBeenCalled();
      expect(findLastCloses).not.toHaveBeenCalled();
    });

    it('los metadatos pueden ser null (sin dato todavía)', async () => {
      readKind.mockResolvedValue(null);
      readInterval.mockResolvedValue(null);
      expect(await service.getPortfolio()).toMatchObject({
        marketDataKind: null,
        quoteIntervalSeconds: null,
      });
    });

    it('si falla la lectura del tipo de datos, el error llega (no se adivina)', async () => {
      readKind.mockRejectedValue(new Error('base caída'));
      await expect(service.getPortfolio()).rejects.toThrow('base caída');
    });

    it('una compra en USD con cotización: valor, costo y la fecha de sesión de la cotización', async () => {
      givenLedger(
        { rows: [buy(1, 1, '2026-03-02', '10', '150')], instruments: [instrument(1, 'AAPL')] },
        [quote('AAPL', 200, '2026-03-31T19:00:00.000Z')],
      );

      const response = await service.getPortfolio();

      expect(response.positions).toHaveLength(1);
      expect(response.positions[0]).toMatchObject({
        price: 200,
        priceAt: '2026-03-31T19:00:00.000Z',
        value: { local: 2000, base: 2000 },
        cost: { local: 1500, base: 1500 },
      });
      // Se piden las cotizaciones de los símbolos del libro, una sola vez para ellos.
      expect(readMany).toHaveBeenCalledWith(['AAPL']);
    });

    it('en USD no se pide el par USD/MXN; en MXN sí', async () => {
      givenLedger(
        { rows: [buy(1, 1, '2026-03-02', '10', '150')], instruments: [instrument(1, 'AAPL')] },
        [quote('AAPL', 200)],
      );

      await service.getPortfolio('USD');
      expect(findFxInstruments).toHaveBeenLastCalledWith([]);

      await service.getPortfolio('MXN');
      expect(findFxInstruments).toHaveBeenLastCalledWith(['USD/MXN']);
    });

    it('con EUR y GBX se piden EUR/USD y GBP/USD (más USD/MXN en pesos), en una sola consulta', async () => {
      givenLedger({
        rows: [buy(1, 1, '2026-03-02', '1', '10'), buy(2, 2, '2026-03-02', '1', '10')],
        instruments: [instrument(1, 'SXR8.DE', 'EUR'), instrument(2, 'CSPX.L', 'GBX')],
      });

      await service.getPortfolio('MXN');

      expect(findFxInstruments).toHaveBeenCalledTimes(1);
      expect(findFxInstruments).toHaveBeenCalledWith(['EUR/USD', 'GBP/USD', 'USD/MXN']);
    });

    describe('tipo de cambio actual', () => {
      const pairs: FxPairInstrument[] = [{ id: 90, symbol: 'USD/MXN', isTracked: true }];
      const last: LastClose = {
        date: '2026-03-27',
        close: 20,
        time: new Date('2026-03-27T00:00:00.000Z'),
      };

      beforeEach(() => {
        givenLedger(
          {
            rows: [buy(1, 1, '2026-03-02', '10', '100', '1')],
            instruments: [instrument(1, 'AAPL')],
          },
          [quote('AAPL', 100), quote('USD/MXN', 21, '2026-04-01T11:00:00.000Z')],
        );
        findFxInstruments.mockResolvedValue(pairs);
        findDailyCloses.mockResolvedValue(
          new Map([[90, closes(['2026-03-02', 17], ['2026-03-27', 20])]]),
        );
        findLastCloses.mockResolvedValue(new Map([[90, last]]));
      });

      it('par en seguimiento con cotización: la cotización (source "quote")', async () => {
        const { fxRates, totals } = await service.getPortfolio('MXN');
        expect(fxRates).toEqual([
          { pair: 'USD/MXN', rate: 21, at: '2026-04-01T11:00:00.000Z', source: 'quote' },
        ]);
        expect(totals.value).toBe(1000 * 21);
      });

      it('par en seguimiento sin cotización: el último cierre diario con su fecha (source "daily")', async () => {
        readMany.mockImplementation((symbols) =>
          Promise.resolve(new Map(symbols.includes('AAPL') ? [['AAPL', quote('AAPL', 100)]] : [])),
        );
        const { fxRates, totals } = await service.getPortfolio('MXN');
        expect(fxRates).toEqual([
          { pair: 'USD/MXN', rate: 20, at: '2026-03-27T00:00:00.000Z', source: 'daily' },
        ]);
        expect(totals.value).toBe(1000 * 20);
      });

      it('par que NO está en seguimiento: ni siquiera se leen sus cotizaciones y se usa el cierre diario', async () => {
        findFxInstruments.mockResolvedValue([{ id: 90, symbol: 'USD/MXN', isTracked: false }]);
        const { fxRates } = await service.getPortfolio('MXN');
        expect(fxRates[0]).toMatchObject({ rate: 20, source: 'daily' });
        // Las cotizaciones se piden solo de los instrumentos del libro y de los pares seguidos.
        for (const call of readMany.mock.calls) expect(call[0]).not.toContain('USD/MXN');
      });

      it('un cierre diario viejo se usa igual (con su fecha), no se descarta por antigüedad', async () => {
        findLastCloses.mockResolvedValue(
          new Map([
            [90, { date: '2025-01-03', close: 19, time: new Date('2025-01-03T00:00:00.000Z') }],
          ]),
        );
        readMany.mockImplementation(() => Promise.resolve(new Map([['AAPL', quote('AAPL', 100)]])));
        const { fxRates } = await service.getPortfolio('MXN');
        expect(fxRates).toEqual([
          { pair: 'USD/MXN', rate: 19, at: '2025-01-03T00:00:00.000Z', source: 'daily' },
        ]);
      });

      it('sin cotización ni cierre diario: el par no está y el total en pesos es null con su aviso', async () => {
        readMany.mockImplementation(() => Promise.resolve(new Map([['AAPL', quote('AAPL', 100)]])));
        findLastCloses.mockResolvedValue(new Map());
        findDailyCloses.mockResolvedValue(new Map());
        const response = await service.getPortfolio('MXN');
        expect(response.fxRates).toEqual([]);
        expect(response.totals.value).toBeNull();
        expect(response.warnings).toContainEqual(
          expect.objectContaining({ code: 'missing_fx_rate', symbol: 'USD/MXN' }),
        );
      });

      it('los cierres diarios de los pares se piden en UNA consulta desde una semana antes de la primera operación', async () => {
        findFxInstruments.mockResolvedValue([
          { id: 90, symbol: 'USD/MXN', isTracked: false },
          { id: 91, symbol: 'EUR/USD', isTracked: false },
        ]);
        givenLedger({
          rows: [buy(1, 1, '2026-03-10', '1', '10'), buy(2, 2, '2026-03-12', '1', '10')],
          instruments: [instrument(1, 'AAPL'), instrument(2, 'SXR8.DE', 'EUR')],
        });

        await service.getPortfolio('MXN');

        expect(findDailyCloses).toHaveBeenCalledTimes(1);
        expect(findDailyCloses).toHaveBeenCalledWith([90, 91], '2026-03-03', '2026-04-01');
        expect(findLastCloses).toHaveBeenCalledTimes(1);
        expect(findLastCloses).toHaveBeenCalledWith([90, 91]);
      });
    });

    it('sin cotización: el aviso missing_price y totales nulos', async () => {
      givenLedger({
        rows: [buy(1, 1, '2026-03-02', '10', '150')],
        instruments: [instrument(1, 'AAPL')],
      });
      const response = await service.getPortfolio();
      expect(response.positions[0]?.price).toBeNull();
      expect(response.warnings).toContainEqual({ code: 'missing_price', symbol: 'AAPL' });
      expect(response.totals.value).toBeNull();
    });
  });

  describe('getHistory', () => {
    const rows = [buy(1, 1, '2026-02-10', '10', '100'), buy(2, 2, '2026-03-03', '5', '50')];
    const instruments = [instrument(1, 'AAPL'), instrument(2, 'MSFT')];
    const dailyOf = new Map<number, DailyClose[]>([
      [
        1,
        closes(['2026-02-09', 99], ['2026-02-10', 100], ['2026-03-02', 110], ['2026-03-03', 112]),
      ],
      [2, closes(['2026-03-03', 50], ['2026-03-04', 52])],
    ]);

    beforeEach(() => {
      givenLedger({ rows, instruments }, [quote('AAPL', 120), quote('MSFT', 60)]);
      findDailyCloses.mockResolvedValue(dailyOf);
    });

    it('vacío: sin puntos y sin consultar velas', async () => {
      givenLedger({ rows: [], instruments: [] });
      expect(await service.getHistory('MXN', '3M')).toEqual({
        currency: 'MXN',
        range: '3M',
        points: [],
      });
      expect(findDailyCloses).not.toHaveBeenCalled();
    });

    it('por defecto USD y 1Y', async () => {
      const response = await service.getHistory();
      expect(response).toMatchObject({ currency: 'USD', range: '1Y' });
    });

    it('los cierres de TODOS los instrumentos se piden en UNA consulta, solo del rango necesario', async () => {
      await service.getHistory('USD', '1M');

      // Sin pares de divisas (todo en USD): una sola consulta de velas, para los dos instrumentos.
      expect(findDailyCloses).toHaveBeenCalledTimes(1);
      // 1M desde el 1 de abril es el 1 de marzo; se leen 10 días más para valorar el primer día.
      expect(findDailyCloses).toHaveBeenCalledWith([1, 2], '2026-02-19', '2026-04-01');
    });

    it.each(['1Y', 'MAX', 'YTD'] as const)(
      'rango %s: no se leen velas de antes de la primera operación (menos 10 días)',
      async (range) => {
        await service.getHistory('USD', range);
        // La primera operación es del 10 de febrero: se lee desde el 31 de enero, no desde hace un año.
        expect(findDailyCloses).toHaveBeenCalledWith([1, 2], '2026-01-31', '2026-04-01');
      },
    );

    it.each([
      ['MAX', '2026-02-10'], // sin inicio: desde la primera operación
      ['1Y', '2026-02-10'], // el rango empieza antes de la primera operación: se recorta
      ['YTD', '2026-02-10'], // idem (1 de enero)
      ['3M', '2026-02-10'], // 1 de enero, también antes
      ['1M', '2026-03-02'], // empieza el 1 de marzo (domingo): el primer punto es la sesión del lunes
    ] as const)('rango %s: el histórico empieza el %s', async (range, expectedStart) => {
      const { points } = await service.getHistory('USD', range);
      expect(points[0]?.date).toBe(expectedStart);
      expect(points.every((point) => point.date >= expectedStart)).toBe(true);
    });

    it('con pares de divisas, además de la consulta de velas hay UNA para todos los pares', async () => {
      givenLedger(
        { rows: [buy(1, 1, '2026-03-10', '1', '10')], instruments: [instrument(1, 'AAPL')] },
        [quote('AAPL', 12)],
      );
      findFxInstruments.mockResolvedValue([{ id: 90, symbol: 'USD/MXN', isTracked: false }]);
      findDailyCloses.mockResolvedValue(new Map());

      await service.getHistory('MXN', 'MAX');

      expect(findDailyCloses).toHaveBeenCalledTimes(2);
      expect(findDailyCloses).toHaveBeenCalledWith([90], '2026-03-03', '2026-04-01');
      expect(findDailyCloses).toHaveBeenCalledWith([1], '2026-02-28', '2026-04-01');
    });

    it('el último punto es el total de ahora, con la fecha de hoy del usuario', async () => {
      const portfolio = await service.getPortfolio('USD');
      const { points } = await service.getHistory('USD', 'MAX');

      const last = points.at(-1);
      expect(last).toEqual({
        date: '2026-04-01',
        value: portfolio.totals.value,
        netContributed: portfolio.totals.netContributed,
      });
      // 10 AAPL a 120 más 5 MSFT a 60.
      expect(last?.value).toBe(1200 + 300);
      expect(new Set(points.map((point) => point.date)).size).toBe(points.length);
    });

    const serviceAt = (instant: string) =>
      new PortfolioService(
        {
          loadLedger,
          findFxInstruments,
          findDailyCloses,
          findLastCloses,
        } as unknown as PortfolioRepository,
        { readMany } as unknown as QuoteReaderService,
        { read: readKind } as unknown as MarketDataKindService,
        { read: readInterval } as unknown as QuoteIntervalService,
        () => new Date(instant),
      );

    it('con la hora local todavía en el día anterior a UTC, "hoy" es el día local', async () => {
      // 03:00 UTC del 2 de abril son las 22:00 del 1 de abril en UTC-5.
      const { points } = await serviceAt('2026-04-02T03:00:00.000Z').getHistory('USD', 'MAX');
      expect(points.at(-1)?.date).toBe('2026-04-01');
      expect(findDailyCloses).toHaveBeenCalledWith([1, 2], '2026-01-31', '2026-04-01');
    });

    it('a las 00:30 locales (05:30 UTC) el último punto ya es de hoy, no del día anterior', async () => {
      const { points } = await serviceAt('2026-04-01T05:30:00.000Z').getHistory('USD', 'MAX');
      expect(points.at(-1)?.date).toBe('2026-04-01');
    });

    it('YTD empieza el 1 de enero del año LOCAL: a las 23:30 locales del 31 de diciembre sigue siendo el año que acaba', async () => {
      // 04:30 UTC del 1 de enero de 2027 son las 23:30 del 31 de diciembre de 2026 en UTC-5.
      givenLedger(
        { rows: [buy(1, 1, '2025-06-02', '10', '100')], instruments: [instrument(1, 'AAPL')] },
        [quote('AAPL', 120)],
      );

      await serviceAt('2027-01-01T04:30:00.000Z').getHistory('USD', 'YTD');

      // YTD de 2026: desde el 1 de enero de 2026 (menos 10 días para valorar el primer día), hasta el 31 de diciembre.
      expect(findDailyCloses).toHaveBeenCalledWith([1], '2025-12-22', '2026-12-31');

      findDailyCloses.mockClear();
      // Pasada la medianoche local, el año es 2027.
      await serviceAt('2027-01-01T05:30:00.000Z').getHistory('USD', 'YTD');
      expect(findDailyCloses).toHaveBeenCalledWith([1], '2026-12-22', '2027-01-01');
    });

    it('sin cotización de un instrumento, el último punto es null (nunca 0)', async () => {
      readMany.mockImplementation(() => Promise.resolve(new Map([['AAPL', quote('AAPL', 120)]])));
      const { points } = await service.getHistory('USD', 'MAX');
      expect(points.at(-1)?.value).toBeNull();
    });
  });
});
