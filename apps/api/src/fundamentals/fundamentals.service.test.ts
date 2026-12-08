import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  FINANCIALS_DEFAULT_LIMIT,
  FUNDAMENTALS_STALE_DAYS,
  type FundamentalsRequest,
  type InstrumentType,
} from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MarketDataKindService } from '../market-data/market-data-kind.service';
import type { FundamentalsRedisService } from './fundamentals-redis.service';
import type { FundamentalsRepository } from './fundamentals.repository';
import type {
  InstrumentLookup,
  ProfileRow,
  QuoteSnapshot,
  StatementDbRow,
  StatusRow,
} from './fundamentals.types';
import {
  FundamentalsService,
  NOT_A_STOCK_ERROR,
  resolveFinancialsLimit,
} from './fundamentals.service';

const NOW = new Date('2026-12-07T12:00:00.000Z');
const DAY = 86_400_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const stock = (overrides: Partial<InstrumentLookup> = {}): InstrumentLookup => ({
  id: 1,
  symbol: 'KO',
  type: 'stock',
  currency: 'USD',
  ...overrides,
});

const status = (overrides: Partial<StatusRow> = {}): StatusRow => ({
  status: 'ready',
  message: null,
  requestedAt: null,
  secFetchedAt: ago(DAY),
  finnhubFetchedAt: ago(DAY),
  updatedAt: ago(DAY),
  ...overrides,
});

const profile = (overrides: Partial<ProfileRow> = {}): ProfileRow => ({
  cik: '0000021344',
  legalName: 'Coca-Cola Co',
  sicCode: '2080',
  sicDescription: 'Beverages',
  industry: 'Beverages',
  fiscalYearEnd: '1231',
  stateOfIncorporation: 'DE',
  website: null,
  ipoDate: null,
  sharesOutstanding: 4_300_000_000,
  marketCap: 300_000_000_000,
  beta: 0.6,
  ...overrides,
});

const statement = (periodType: 'annual' | 'quarter', periodEnd: string): StatementDbRow => ({
  periodType,
  periodEnd: new Date(`${periodEnd}T00:00:00.000Z`),
  fiscalYear: Number(periodEnd.slice(0, 4)),
  fiscalPeriod: periodType === 'annual' ? 'FY' : 'Q1',
  form: null,
  filedAt: null,
  derived: false,
  data: {
    income: { revenue: 10e9, grossProfit: 6e9, netIncome: 2e9, epsDiluted: 0.5 },
    balance: { equity: 25e9, totalAssets: 100e9, longTermDebt: 40e9 },
    cashflow: {},
  },
});

describe('FundamentalsService', () => {
  const findInstrument = vi.fn<FundamentalsRepository['findInstrument']>();
  const findStatus = vi.fn<FundamentalsRepository['findStatus']>();
  const findProfile = vi.fn<FundamentalsRepository['findProfile']>();
  const findQuote = vi.fn<FundamentalsRepository['findQuote']>();
  const findStatements = vi.fn<FundamentalsRepository['findStatements']>();
  const findEarnings = vi.fn<FundamentalsRepository['findEarnings']>();
  const findRecommendations = vi.fn<FundamentalsRepository['findRecommendations']>();
  const recordRequest = vi.fn<FundamentalsRepository['recordRequest']>();
  const publishRequest = vi.fn<FundamentalsRedisService['publishRequest']>();
  const readKind = vi.fn<MarketDataKindService['read']>();
  let service: FundamentalsService;

  beforeEach(() => {
    for (const mock of [
      findInstrument,
      findStatus,
      findProfile,
      findQuote,
      findStatements,
      findEarnings,
      findRecommendations,
      recordRequest,
      publishRequest,
      readKind,
    ]) {
      mock.mockReset();
    }
    findInstrument.mockResolvedValue(stock());
    findStatus.mockResolvedValue(status());
    findProfile.mockResolvedValue(null);
    findQuote.mockResolvedValue(null);
    findStatements.mockResolvedValue([]);
    findEarnings.mockResolvedValue([]);
    findRecommendations.mockResolvedValue([]);
    recordRequest.mockResolvedValue(true);
    publishRequest.mockResolvedValue(true);
    readKind.mockResolvedValue('real');
    service = new FundamentalsService(
      {
        findInstrument,
        findStatus,
        findProfile,
        findQuote,
        findStatements,
        findEarnings,
        findRecommendations,
        recordRequest,
      } as unknown as FundamentalsRepository,
      { publishRequest } as unknown as FundamentalsRedisService,
      { read: readKind } as unknown as MarketDataKindService,
      () => NOW,
    );
  });

  describe('validación del instrumento (todos los métodos)', () => {
    const calls: Array<[string, () => Promise<unknown>]> = [
      ['getOverview', () => service.getOverview('KO')],
      ['getFinancials', () => service.getFinancials('KO')],
      ['getRatiosHistory', () => service.getRatiosHistory('KO')],
      ['getEarnings', () => service.getEarnings('KO')],
      ['getRecommendations', () => service.getRecommendations('KO')],
    ];

    it.each(calls)('%s: 404 si el instrumento no existe', async (_name, call) => {
      findInstrument.mockResolvedValue(null);

      const error = await call().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(NotFoundException);
      expect((error as NotFoundException).message).toBe('No existe el instrumento KO');
    });

    it.each(calls)('%s: 400 si no es una acción', async (_name, call) => {
      findInstrument.mockResolvedValue(stock({ type: 'etf' }));

      const error = await call().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).message).toBe(
        'Solo las acciones tienen datos fundamentales',
      );
      expect(NOT_A_STOCK_ERROR).toBe('Solo las acciones tienen datos fundamentales');
    });

    it.each([
      'etf',
      'forex',
      'crypto',
      'index',
      'commodity',
      'bond',
    ] as const satisfies readonly InstrumentType[])(
      'un instrumento de tipo %s no tiene fundamentales y no dispara ninguna carga',
      async (type) => {
        findInstrument.mockResolvedValue(stock({ type }));

        await expect(service.getOverview('XYZ')).rejects.toBeInstanceOf(BadRequestException);

        expect(findStatus).not.toHaveBeenCalled();
        expect(recordRequest).not.toHaveBeenCalled();
        expect(publishRequest).not.toHaveBeenCalled();
      },
    );

    it('un instrumento que no existe tampoco dispara ninguna carga', async () => {
      findInstrument.mockResolvedValue(null);

      await expect(service.getOverview('NOPE')).rejects.toBeInstanceOf(NotFoundException);

      expect(recordRequest).not.toHaveBeenCalled();
    });
  });

  describe('getOverview: cuándo se pide la carga', () => {
    const request = (reason: string): FundamentalsRequest => ({
      symbol: 'KO',
      reason: reason as FundamentalsRequest['reason'],
      at: '2026-12-07T12:00:00.000Z',
    });

    it('sin fila: la escribe (observado null), avisa con missing y responde pending', async () => {
      findStatus
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          status({ status: 'pending', secFetchedAt: null, finnhubFetchedAt: null }),
        );

      const overview = await service.getOverview('KO');

      expect(recordRequest).toHaveBeenCalledWith(1, null, NOW);
      expect(publishRequest).toHaveBeenCalledTimes(1);
      expect(publishRequest).toHaveBeenCalledWith(request('missing'));
      expect(overview).toMatchObject({
        symbol: 'KO',
        status: 'pending',
        profile: null,
        ratios: null,
        updatedAt: null,
      });
    });

    it('sin fila y sin poder releerla, responde pending igualmente', async () => {
      findStatus.mockResolvedValue(null);

      const overview = await service.getOverview('KO');

      expect(overview.status).toBe('pending');
    });

    it('ready con datos viejos: pide (stale), conserva ready y sigue sirviendo los datos', async () => {
      const stale = status({ secFetchedAt: ago((FUNDAMENTALS_STALE_DAYS + 1) * DAY) });
      findStatus.mockResolvedValue(stale);
      findProfile.mockResolvedValue(profile());
      findStatements.mockResolvedValue([statement('annual', '2025-12-31')]);

      const overview = await service.getOverview('KO');

      expect(recordRequest).toHaveBeenCalledWith(1, stale, NOW);
      expect(publishRequest).toHaveBeenCalledWith(request('stale'));
      expect(overview.status).toBe('ready');
      expect(overview.profile?.legalName).toBe('Coca-Cola Co');
      expect(overview.ratios).not.toBeNull();
    });

    it('ready con datos recientes: no escribe ni avisa', async () => {
      await service.getOverview('KO');

      expect(recordRequest).not.toHaveBeenCalled();
      expect(publishRequest).not.toHaveBeenCalled();
    });

    it('con una solicitud pendiente de menos de 2 minutos: no repite la escritura ni el aviso', async () => {
      findStatus.mockResolvedValue(
        status({ status: 'pending', secFetchedAt: null, requestedAt: ago(30_000) }),
      );

      await service.getOverview('KO');

      expect(recordRequest).not.toHaveBeenCalled();
      expect(publishRequest).not.toHaveBeenCalled();
    });

    it('con una solicitud pendiente de hace más de 2 minutos: la repite', async () => {
      findStatus.mockResolvedValue(
        status({ status: 'pending', secFetchedAt: null, requestedAt: ago(5 * 60_000) }),
      );

      await service.getOverview('KO');

      expect(publishRequest).toHaveBeenCalledWith(request('missing'));
    });

    it('loading: no pide nada', async () => {
      findStatus.mockResolvedValue(status({ status: 'loading', secFetchedAt: null }));

      const overview = await service.getOverview('KO');

      expect(overview.status).toBe('loading');
      expect(recordRequest).not.toHaveBeenCalled();
    });

    it.each([
      ['error', 30 * 60_000, false],
      ['error', 61 * 60_000, true],
      ['unavailable', 29 * DAY, false],
      ['unavailable', 31 * DAY, true],
    ] as const)('%s con %s ms de antigüedad: pide = %s', async (state, age, expected) => {
      findStatus.mockResolvedValue(
        status({ status: state, message: 'motivo', secFetchedAt: null, updatedAt: ago(age) }),
      );

      const overview = await service.getOverview('KO');

      expect(recordRequest).toHaveBeenCalledTimes(expected ? 1 : 0);
      expect(publishRequest).toHaveBeenCalledTimes(expected ? 1 : 0);
      // El estado sigue siendo el que escribió el worker, con su mensaje.
      expect(overview).toMatchObject({ status: state, message: 'motivo' });
    });

    it('si otra petición simultánea ganó la escritura (recordRequest false), NO avisa', async () => {
      findStatus.mockResolvedValue(status({ secFetchedAt: ago(10 * DAY) }));
      recordRequest.mockResolvedValue(false);

      await service.getOverview('KO');

      expect(recordRequest).toHaveBeenCalledTimes(1);
      expect(publishRequest).not.toHaveBeenCalled();
    });

    it('escribe ANTES de avisar: la BD es la fuente de verdad y Redis solo avisa', async () => {
      const order: string[] = [];
      findStatus
        .mockResolvedValueOnce(null)
        .mockResolvedValue(status({ status: 'pending', secFetchedAt: null }));
      recordRequest.mockImplementation(() => {
        order.push('escribe');
        return Promise.resolve(true);
      });
      publishRequest.mockImplementation(() => {
        order.push('avisa');
        return Promise.resolve(true);
      });

      await service.getOverview('KO');

      expect(order).toEqual(['escribe', 'avisa']);
    });

    it('si Redis falla (publishRequest devuelve false) la respuesta es la misma', async () => {
      findStatus
        .mockResolvedValueOnce(null)
        .mockResolvedValue(status({ status: 'pending', secFetchedAt: null }));
      publishRequest.mockResolvedValue(false);

      await expect(service.getOverview('KO')).resolves.toMatchObject({ status: 'pending' });
    });

    it('usa el reloj inyectado para la solicitud', async () => {
      findStatus
        .mockResolvedValueOnce(null)
        .mockResolvedValue(status({ status: 'pending', secFetchedAt: null }));

      await service.getOverview('KO');

      expect(publishRequest.mock.calls[0]?.[0].at).toBe('2026-12-07T12:00:00.000Z');
    });
  });

  describe('getOverview: respuesta', () => {
    it('perfil con isFinancial, ratios con la fuente del precio y updatedAt', async () => {
      findProfile.mockResolvedValue(profile());
      findQuote.mockResolvedValue({ price: 70, quotedAt: ago(60_000) } satisfies QuoteSnapshot);
      findStatements.mockImplementation((_id, type) =>
        Promise.resolve([statement(type, type === 'annual' ? '2025-12-31' : '2026-09-30')]),
      );
      findStatus.mockResolvedValue(
        status({ secFetchedAt: ago(2 * DAY), finnhubFetchedAt: ago(DAY) }),
      );

      const overview = await service.getOverview('KO');

      expect(overview.profile).toMatchObject({ cik: '0000021344', isFinancial: false });
      expect(overview.ratios).toMatchObject({ priceSource: 'quote', price: 70 });
      expect(overview.updatedAt).toBe(ago(DAY).toISOString()); // la más reciente de las dos cargas
    });

    it('sin cotización, el precio sale del perfil (fuente profile)', async () => {
      findProfile.mockResolvedValue(profile());
      findStatements.mockImplementation((_id, type) =>
        Promise.resolve([statement(type, type === 'annual' ? '2025-12-31' : '2026-09-30')]),
      );

      const overview = await service.getOverview('KO');

      expect(overview.ratios).toMatchObject({ priceSource: 'profile' });
      expect(overview.ratios?.price).toBeCloseTo(300e9 / 4.3e9, 6);
    });

    describe('precio de los ratios según el tipo de datos', () => {
      const withStatements = () =>
        findStatements.mockImplementation((_id, type) =>
          Promise.resolve([statement(type, type === 'annual' ? '2025-12-31' : '2026-09-30')]),
        );

      it('con datos simulados (mock) ignora la cotización y usa el precio del perfil', async () => {
        readKind.mockResolvedValue('mock');
        findProfile.mockResolvedValue(profile());
        findQuote.mockResolvedValue({ price: 70, quotedAt: ago(60_000) });
        withStatements();

        const overview = await service.getOverview('KO');

        expect(overview.ratios).toMatchObject({
          priceSource: 'profile',
          asOf: ago(DAY).toISOString(),
        });
        expect(overview.ratios?.price).toBeCloseTo(300e9 / 4.3e9, 6);
      });

      it('con datos simulados y sin perfil, los ratios de precio son null (mejor un hueco)', async () => {
        readKind.mockResolvedValue('mock');
        findQuote.mockResolvedValue({ price: 70, quotedAt: ago(60_000) });
        withStatements();

        const overview = await service.getOverview('KO');

        expect(overview.ratios).toMatchObject({ price: null, priceSource: null, pe: null });
        expect(overview.ratios?.netMargin).not.toBeNull();
      });

      it('con datos reales y una cotización más nueva que el perfil, usa la cotización', async () => {
        readKind.mockResolvedValue('real');
        findProfile.mockResolvedValue(profile());
        findQuote.mockResolvedValue({ price: 70, quotedAt: ago(60_000) });
        withStatements();

        const overview = await service.getOverview('KO');

        expect(overview.ratios).toMatchObject({ priceSource: 'quote', price: 70 });
      });

      it('con datos reales y una cotización más vieja que el perfil, usa el perfil', async () => {
        readKind.mockResolvedValue('real');
        findProfile.mockResolvedValue(profile());
        findQuote.mockResolvedValue({ price: 70, quotedAt: ago(30 * DAY) });
        withStatements();

        const overview = await service.getOverview('KO');

        expect(overview.ratios).toMatchObject({ priceSource: 'profile' });
      });

      it('sin valor registrado trata los datos como reales', async () => {
        readKind.mockResolvedValue(null);
        findProfile.mockResolvedValue(profile());
        findQuote.mockResolvedValue({ price: 70, quotedAt: ago(60_000) });
        withStatements();

        const overview = await service.getOverview('KO');

        expect(overview.ratios).toMatchObject({ priceSource: 'quote', price: 70 });
      });

      it('si no se puede leer el tipo de datos, falla (no adivina con una cotización posiblemente falsa)', async () => {
        readKind.mockRejectedValue(new Error('connection refused'));
        findQuote.mockResolvedValue({ price: 70, quotedAt: ago(60_000) });
        withStatements();

        await expect(service.getOverview('KO')).rejects.toThrow('connection refused');
      });

      it('solo /fundamentals lo lee: los demás métodos no consultan el tipo de datos', async () => {
        await service.getFinancials('KO');
        await service.getRatiosHistory('KO');
        await service.getEarnings('KO');
        await service.getRecommendations('KO');

        expect(readKind).not.toHaveBeenCalled();
      });
    });

    it('una entidad financiera (SIC 6021) tiene debtToEquity y evEbitda en null', async () => {
      findProfile.mockResolvedValue(profile({ sicCode: '6021', legalName: 'Banco' }));
      findQuote.mockResolvedValue({ price: 70, quotedAt: ago(60_000) });
      findStatements.mockImplementation((_id, type) =>
        Promise.resolve([statement(type, type === 'annual' ? '2025-12-31' : '2026-09-30')]),
      );

      const overview = await service.getOverview('JPM');

      expect(overview.profile?.isFinancial).toBe(true);
      expect(overview.ratios?.debtToEquity).toBeNull();
      expect(overview.ratios?.evEbitda).toBeNull();
    });

    it('sin estados financieros, ratios es null (aunque haya perfil)', async () => {
      findProfile.mockResolvedValue(profile());

      const overview = await service.getOverview('KO');

      expect(overview.profile).not.toBeNull();
      expect(overview.ratios).toBeNull();
    });

    it('lee 3 años y 8 trimestres para los ratios', async () => {
      await service.getOverview('KO');

      expect(findStatements).toHaveBeenCalledWith(1, 'annual', 3);
      expect(findStatements).toHaveBeenCalledWith(1, 'quarter', 8);
    });

    it('message solo aparece si el worker lo escribió', async () => {
      expect(await service.getOverview('KO')).not.toHaveProperty('message');

      findStatus.mockResolvedValue(status({ status: 'unavailable', message: 'Cuentas en IFRS' }));
      expect((await service.getOverview('KO')).message).toBe('Cuentas en IFRS');
    });

    it('updatedAt es null si nunca se han cargado datos', async () => {
      findStatus.mockResolvedValue(
        status({ status: 'pending', secFetchedAt: null, finnhubFetchedAt: null }),
      );

      expect((await service.getOverview('KO')).updatedAt).toBeNull();
    });

    it('con solo la carga de Finnhub, updatedAt es esa', async () => {
      findStatus.mockResolvedValue(status({ secFetchedAt: null, finnhubFetchedAt: ago(DAY) }));

      expect((await service.getOverview('KO')).updatedAt).toBe(ago(DAY).toISOString());
    });
  });

  describe('resolveFinancialsLimit', () => {
    it('sin limit usa 10 años o 12 trimestres', () => {
      expect(resolveFinancialsLimit('annual', undefined)).toBe(10);
      expect(resolveFinancialsLimit('quarter', undefined)).toBe(12);
    });

    it.each([
      ['annual', 1],
      ['annual', 12],
      ['quarter', 1],
      ['quarter', 24],
    ] as const)('acepta %s con limit %s', (period, limit) => {
      expect(resolveFinancialsLimit(period, limit)).toBe(limit);
    });

    it('el máximo de los años es 12 y el de los trimestres, 24', () => {
      expect(() => resolveFinancialsLimit('annual', 13)).toThrow(BadRequestException);
      expect(() => resolveFinancialsLimit('annual', 24)).toThrow(
        /entre 1 y 12 para los periodos anuales/,
      );
      expect(() => resolveFinancialsLimit('quarter', 25)).toThrow(
        /entre 1 y 24 para los periodos trimestrales/,
      );
    });
  });

  describe('getFinancials', () => {
    it('por defecto: anual y 10 periodos, con la divisa y el símbolo del instrumento', async () => {
      findStatements.mockResolvedValue([
        statement('annual', '2025-12-31'),
        statement('annual', '2024-12-31'),
      ]);

      const response = await service.getFinancials('KO');

      expect(findStatements).toHaveBeenCalledWith(1, 'annual', FINANCIALS_DEFAULT_LIMIT.annual);
      expect(response).toMatchObject({ symbol: 'KO', currency: 'USD', periodType: 'annual' });
      expect(response.rows.map((row) => row.periodEnd)).toEqual(['2025-12-31', '2024-12-31']);
    });

    it('trimestral por defecto son 12 y se respeta limit', async () => {
      await service.getFinancials('KO', 'quarter');
      await service.getFinancials('KO', 'quarter', 20);

      expect(findStatements).toHaveBeenNthCalledWith(1, 1, 'quarter', 12);
      expect(findStatements).toHaveBeenNthCalledWith(2, 1, 'quarter', 20);
    });

    it('sin datos todavía responde con la lista vacía (no es un error)', async () => {
      await expect(service.getFinancials('KO')).resolves.toMatchObject({ rows: [] });
    });

    it('un limit por encima del máximo del periodo es un 400, sin consultar nada', async () => {
      await expect(service.getFinancials('KO', 'annual', 13)).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(findStatements).not.toHaveBeenCalled();
      expect(findInstrument).not.toHaveBeenCalled();
    });

    it('no dispara la carga de fundamentales', async () => {
      await service.getFinancials('KO');

      expect(recordRequest).not.toHaveBeenCalled();
      expect(publishRequest).not.toHaveBeenCalled();
    });
  });

  describe('getRatiosHistory', () => {
    const annuals = (n: number) =>
      Array.from({ length: n }, (_unused, i) => statement('annual', `${2025 - i}-12-31`));

    it('lee un periodo más (anual) o tres más (trimestral) para promediar y devuelve solo los que tocan', async () => {
      findStatements.mockResolvedValue(annuals(11));

      const response = await service.getRatiosHistory('KO', 'annual');

      expect(findStatements).toHaveBeenCalledWith(1, 'annual', 11);
      expect(response.points).toHaveLength(10);
      expect(response.periodType).toBe('annual');
      expect(response.points[0]?.periodEnd).toBe('2025-12-31');
    });

    it('trimestral: lee 15 y devuelve 12', async () => {
      const quarters = Array.from({ length: 15 }, (_unused, i) => {
        const date = new Date(Date.UTC(2026, 8 - i * 3, 30));
        return statement('quarter', date.toISOString().slice(0, 10));
      });
      findStatements.mockResolvedValue(quarters);

      const response = await service.getRatiosHistory('KO', 'quarter');

      expect(findStatements).toHaveBeenCalledWith(1, 'quarter', 15);
      expect(response.points).toHaveLength(12);
    });

    it('los puntos salen del más reciente al más antiguo y con los márgenes calculados', async () => {
      findStatements.mockResolvedValue(annuals(3));

      const { points } = await service.getRatiosHistory('KO');

      expect(points.map((point) => point.fiscalYear)).toEqual([2025, 2024, 2023]);
      expect(points[0]?.grossMargin).toBeCloseTo(0.6, 6);
      expect(points[0]?.debtToEquity).toBeCloseTo(40 / 25, 6);
    });

    it('en una entidad financiera, debtToEquity es null en todos los puntos', async () => {
      findProfile.mockResolvedValue(profile({ sicCode: '6021' }));
      findStatements.mockResolvedValue(annuals(3));

      const { points } = await service.getRatiosHistory('JPM');

      expect(points.every((point) => point.debtToEquity === null)).toBe(true);
      expect(points[0]?.grossMargin).not.toBeNull();
    });

    it('sin datos devuelve una lista vacía', async () => {
      await expect(service.getRatiosHistory('KO')).resolves.toMatchObject({ points: [] });
    });
  });

  describe('getEarnings', () => {
    it('separa la próxima fecha (hoy en adelante, con el reloj inyectado) y el historial', async () => {
      findEarnings.mockResolvedValue([
        {
          fiscalYear: 2026,
          fiscalQuarter: 4,
          periodEnd: new Date('2026-09-30T00:00:00.000Z'),
          reportDate: new Date('2026-10-30T00:00:00.000Z'),
          epsActual: 2.1,
          epsEstimate: 2,
          revenueActual: 1,
          revenueEstimate: 1,
        },
        {
          fiscalYear: 2027,
          fiscalQuarter: 1,
          periodEnd: null,
          reportDate: new Date('2027-01-29T00:00:00.000Z'),
          epsActual: null,
          epsEstimate: 2.3,
          revenueActual: null,
          revenueEstimate: null,
        },
      ]);

      const response = await service.getEarnings('KO');

      expect(response.next).toMatchObject({
        fiscalQuarter: 1,
        reportDate: '2027-01-29',
        epsEstimate: 2.3,
      });
      expect(response.history.map((report) => report.fiscalQuarter)).toEqual([4]);
    });

    it('sin datos: next null e historial vacío', async () => {
      await expect(service.getEarnings('KO')).resolves.toEqual({
        symbol: 'KO',
        next: null,
        history: [],
      });
    });
  });

  describe('getRecommendations', () => {
    it('pide los últimos 12 meses y los devuelve en la forma del contrato', async () => {
      findRecommendations.mockResolvedValue([
        {
          period: new Date('2026-12-01T00:00:00.000Z'),
          strongBuy: 12,
          buy: 21,
          hold: 13,
          sell: 3,
          strongSell: 2,
        },
      ]);

      const response = await service.getRecommendations('KO');

      expect(findRecommendations).toHaveBeenCalledWith(1, 12);
      expect(response).toEqual({
        symbol: 'KO',
        trends: [
          { period: '2026-12-01', strongBuy: 12, buy: 21, hold: 13, sell: 3, strongSell: 2 },
        ],
      });
    });

    it('sin datos devuelve una lista vacía', async () => {
      await expect(service.getRecommendations('KO')).resolves.toEqual({ symbol: 'KO', trends: [] });
    });
  });
});
