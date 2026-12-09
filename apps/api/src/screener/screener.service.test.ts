import { BadRequestException } from '@nestjs/common';
import { STATS_PERIOD_DAYS } from '../instruments/instruments.repository';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { InstrumentsRepository } from '../instruments/instruments.repository';
import type { MarketDataKindService } from '../market-data/market-data-kind.service';
import type { MySymbolsService } from '../my-symbols/my-symbols.service';
import type { ScreenerRepository } from './screener.repository';
import { SCREENER_CACHE_TTL_MS, ScreenerService } from './screener.service';
import type { UniverseRecord } from './screener.types';

const NOW = new Date('2026-12-10T22:00:00.000Z');
const FRIDAY = new Date('2026-12-11T21:00:00.000Z');
const THURSDAY = new Date('2026-12-10T21:00:00.000Z');

const record = (
  id: number,
  symbol: string,
  overrides: Partial<UniverseRecord> = {},
): UniverseRecord => ({
  id,
  symbol,
  name: `${symbol} Inc.`,
  type: 'stock',
  exchange: 'NASDAQ',
  currency: 'USD',
  price: 100,
  changePercent: 1,
  volume: 1000,
  quotedAt: FRIDAY,
  hasProfile: false,
  industry: null,
  marketCap: null,
  sharesOutstanding: null,
  beta: null,
  sicCode: null,
  profileFetchedAt: null,
  ...overrides,
});

const params = (search = '') => new URLSearchParams(search);

describe('ScreenerService', () => {
  const repository = {
    loadUniverse: vi.fn<ScreenerRepository['loadUniverse']>(),
    loadCloses: vi.fn<ScreenerRepository['loadCloses']>(),
    loadStatements: vi.fn<ScreenerRepository['loadStatements']>(),
  };
  const instruments = { findStatsMany: vi.fn<InstrumentsRepository['findStatsMany']>() };
  const marketDataKind = { read: vi.fn<MarketDataKindService['read']>() };
  const mySymbols = { symbols: vi.fn<MySymbolsService['symbols']>() };
  let now = NOW;
  let service: ScreenerService;

  beforeEach(() => {
    vi.resetAllMocks();
    now = NOW;
    repository.loadUniverse.mockResolvedValue([
      record(1, 'AAPL', { marketCap: 3_000_000_000_000, industry: 'Technology' }),
      record(2, 'SPY', { type: 'etf', exchange: 'NYSE ARCA' }),
      record(3, 'OLD', { marketCap: 500_000_000, quotedAt: THURSDAY, industry: 'Banks' }),
    ]);
    repository.loadCloses.mockResolvedValue(new Map());
    repository.loadStatements.mockResolvedValue(new Map());
    instruments.findStatsMany.mockResolvedValue(new Map());
    marketDataKind.read.mockResolvedValue('real');
    mySymbols.symbols.mockResolvedValue(new Set());
    service = new ScreenerService(
      repository as unknown as ScreenerRepository,
      instruments as unknown as InstrumentsRepository,
      marketDataKind as unknown as MarketDataKindService,
      mySymbols as unknown as MySymbolsService,
      () => now,
    );
  });

  it('parámetros inválidos: 400 con los mensajes en español y sin tocar la BD', async () => {
    const error = await service.list(params('pe_min=abc&nada=1')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      message: expect.arrayContaining([
        '«nada»: parámetro desconocido.',
        '«pe_min»: «abc» no es un número.',
      ]) as string[],
    });
    expect(repository.loadUniverse).not.toHaveBeenCalled();
    expect(mySymbols.symbols).not.toHaveBeenCalled();
  });

  it('devuelve las filas ordenadas por capitalización, el tamaño del universo y los totales', async () => {
    const response = await service.list(params());
    expect(response.rows.map((row) => row.symbol)).toEqual(['AAPL', 'OLD', 'SPY']);
    expect(response).toMatchObject({
      truncated: false,
      universe: 3,
      matched: 3,
      missingData: 0,
      pricesAsOf: '2026-12-11T21:00:00.000Z',
    });
  });

  it('options: bolsas e industrias distintas de TODO el universo, ordenadas, aunque el filtro excluya filas', async () => {
    const response = await service.list(params('bolsa=NYSE%20ARCA'));
    expect(response.rows.map((row) => row.symbol)).toEqual(['SPY']);
    expect(response.universe).toBe(3);
    expect(response.options).toEqual({
      exchanges: ['NASDAQ', 'NYSE ARCA'],
      industries: ['Banks', 'Technology'],
    });
  });

  it('marca como viejo el valor de una sesión anterior a la más reciente', async () => {
    const response = await service.list(params());
    const stale = Object.fromEntries(response.rows.map((row) => [row.symbol, row.stale]));
    expect(stale).toEqual({ AAPL: false, SPY: false, OLD: true });
  });

  it('pricesAsOf no depende del filtro: es el del universo', async () => {
    const response = await service.list(params('tipo=accion&cap_max=1000'));
    expect(response.rows.map((row) => row.symbol)).toEqual(['OLD']);
    expect(response.pricesAsOf).toBe('2026-12-11T21:00:00.000Z');
  });

  it('el dato que falta se cuenta en missingData', async () => {
    const response = await service.list(params('cap_min=100'));
    expect(response.rows.map((row) => row.symbol)).toEqual(['AAPL', 'OLD']);
    expect(response.missingData).toBe(1); // SPY no tiene capitalización
  });

  it('sin universo: respuesta vacía y pricesAsOf null', async () => {
    repository.loadUniverse.mockResolvedValue([]);
    expect(await service.list(params())).toEqual({
      rows: [],
      truncated: false,
      universe: 0,
      matched: 0,
      missingData: 0,
      options: { exchanges: [], industries: [] },
      pricesAsOf: null,
    });
  });

  describe('lotes', () => {
    it('lee cada tipo de dato UNA vez para todo el universo', async () => {
      await service.list(params());
      expect(repository.loadUniverse).toHaveBeenCalledTimes(1);
      expect(repository.loadCloses).toHaveBeenCalledTimes(1);
      expect(repository.loadStatements).toHaveBeenCalledTimes(1);
      expect(instruments.findStatsMany).toHaveBeenCalledTimes(1);
      expect(marketDataKind.read).toHaveBeenCalledTimes(1);
    });

    it('las velas y los máximos se piden de todos los valores; los estados, solo de las acciones', async () => {
      await service.list(params());
      expect(repository.loadCloses.mock.calls[0]?.[0].map((r) => r.id)).toEqual([1, 2, 3]);
      expect(repository.loadStatements).toHaveBeenCalledWith([1, 3]);
      const [ids, since] = instruments.findStatsMany.mock.calls[0] ?? [];
      expect(ids).toEqual([1, 2, 3]);
      expect(since).toEqual(new Date(NOW.getTime() - STATS_PERIOD_DAYS * 86_400_000));
      expect(STATS_PERIOD_DAYS).toBe(365);
    });
  });

  describe('caché de 60 s', () => {
    it('una segunda petición dentro del plazo no vuelve a calcular el universo', async () => {
      await service.list(params());
      now = new Date(NOW.getTime() + SCREENER_CACHE_TTL_MS - 1);
      await service.list(params());
      expect(repository.loadUniverse).toHaveBeenCalledTimes(1);
      expect(SCREENER_CACHE_TTL_MS).toBe(60_000);
    });

    it('pasado el plazo, lo recalcula', async () => {
      await service.list(params());
      now = new Date(NOW.getTime() + SCREENER_CACHE_TTL_MS);
      await service.list(params());
      expect(repository.loadUniverse).toHaveBeenCalledTimes(2);
    });

    it('el filtro y el orden se aplican en cada petición sobre las mismas filas guardadas', async () => {
      const all = await service.list(params());
      const etfs = await service.list(params('tipo=etf'));
      const byName = await service.list(params('orden=nombre&dir=desc'));
      expect(all.rows).toHaveLength(3);
      expect(etfs.rows.map((row) => row.symbol)).toEqual(['SPY']);
      expect(byName.rows.map((row) => row.symbol)).toEqual(['SPY', 'OLD', 'AAPL']);
      expect(repository.loadUniverse).toHaveBeenCalledTimes(1);
    });

    it('«mis valores» se lee en cada petición y no se guarda en la caché', async () => {
      mySymbols.symbols.mockResolvedValueOnce(new Set(['AAPL']));
      const first = await service.list(params('ver=mios'));
      expect(first.rows.map((row) => row.symbol)).toEqual(['AAPL']);
      expect(first.rows[0]?.mine).toBe(true);

      mySymbols.symbols.mockResolvedValueOnce(new Set(['SPY']));
      const second = await service.list(params());
      expect(second.rows.map((row) => [row.symbol, row.mine])).toEqual([
        ['AAPL', false],
        ['OLD', false],
        ['SPY', true],
      ]);
      expect(repository.loadUniverse).toHaveBeenCalledTimes(1);
      expect(mySymbols.symbols).toHaveBeenCalledTimes(2);
    });

    it('las peticiones simultáneas con la caché fría comparten un solo cálculo', async () => {
      await Promise.all([
        service.list(params()),
        service.list(params('tipo=etf')),
        service.list(params()),
      ]);
      expect(repository.loadUniverse).toHaveBeenCalledTimes(1);
      expect(repository.loadCloses).toHaveBeenCalledTimes(1);
    });

    it('un cálculo fallido no se guarda: la siguiente petición lo intenta otra vez', async () => {
      repository.loadUniverse.mockRejectedValueOnce(new Error('sin conexión'));
      await expect(service.list(params())).rejects.toThrow('sin conexión');
      const response = await service.list(params());
      expect(response.universe).toBe(3);
      expect(repository.loadUniverse).toHaveBeenCalledTimes(2);
    });

    it('una petición inválida no calcula ni guarda nada', async () => {
      await expect(service.list(params('sma50=sube'))).rejects.toThrow(BadRequestException);
      expect(repository.loadUniverse).not.toHaveBeenCalled();
    });
  });

  it('un fallo al leer «mis valores» llega a quien llama (no se sirve un `mine` inventado)', async () => {
    mySymbols.symbols.mockRejectedValue(new Error('sin conexión'));
    await expect(service.list(params())).rejects.toThrow('sin conexión');
  });
});
