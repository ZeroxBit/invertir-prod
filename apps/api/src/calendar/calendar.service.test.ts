import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { useTimeZone } from '../common/time-zone.test-utils';
import type { MySymbolsService } from '../my-symbols/my-symbols.service';
import { RANGE_TOO_LONG_ERROR } from './calendar-range';
import type { CalendarRepository } from './calendar.repository';
import { CalendarService } from './calendar.service';
import type { CalendarRow, CalendarSyncRow } from './calendar.types';

useTimeZone('America/Bogota');

/** 03:00 UTC del lunes 14: en Bogotá (UTC-5) todavía es la noche del domingo 13. */
const NOW = new Date('2026-12-14T03:00:00.000Z');

const row = (symbol: string, date: string, overrides: Partial<CalendarRow> = {}): CalendarRow => ({
  symbol,
  date,
  hour: null,
  fiscalYear: null,
  fiscalQuarter: null,
  epsEstimate: null,
  epsActual: null,
  revenueEstimate: null,
  revenueActual: null,
  name: `${symbol} Inc.`,
  type: 'stock',
  ...overrides,
});

describe('CalendarService', () => {
  const repository = {
    rows: vi.fn<CalendarRepository['rows']>(),
    sync: vi.fn<CalendarRepository['sync']>(),
  };
  const mySymbols = { symbols: vi.fn<MySymbolsService['symbols']>() };
  let service: CalendarService;

  beforeEach(() => {
    vi.resetAllMocks();
    repository.rows.mockResolvedValue([]);
    repository.sync.mockResolvedValue(null);
    mySymbols.symbols.mockResolvedValue(new Set());
    service = new CalendarService(
      repository as unknown as CalendarRepository,
      mySymbols as unknown as MySymbolsService,
      () => NOW,
    );
  });

  it('sin fechas pide la semana del día LOCAL (no la del día UTC)', async () => {
    const response = await service.list({});
    expect(response.from).toBe('2026-12-07');
    expect(response.to).toBe('2026-12-13');
    expect(repository.rows).toHaveBeenCalledWith('2026-12-07', '2026-12-13', undefined);
  });

  it('pasa el rango y el símbolo exactos al repositorio', async () => {
    await service.list({ from: '2026-12-01', to: '2026-12-31', symbol: 'BRK.B' });
    expect(repository.rows).toHaveBeenCalledTimes(1);
    expect(repository.rows).toHaveBeenCalledWith('2026-12-01', '2026-12-31', 'BRK.B');
  });

  it('un rango demasiado largo da 400 sin tocar la BD', async () => {
    await expect(service.list({ from: '2026-12-01', to: '2027-01-01' })).rejects.toThrow(
      new BadRequestException(RANGE_TOO_LONG_ERROR),
    );
    expect(repository.rows).not.toHaveBeenCalled();
    expect(repository.sync).not.toHaveBeenCalled();
  });

  it('ordena con compareEarningsItems: fecha, hora de la sesión, ingresos y símbolo', async () => {
    repository.rows.mockResolvedValue([
      row('ZZZ', '2026-12-10', { hour: null }),
      row('AMC', '2026-12-10', { hour: 'amc', revenueEstimate: 5 }),
      row('LATE', '2026-12-11', { hour: 'bmo' }),
      row('SMALL', '2026-12-10', { hour: 'bmo', revenueEstimate: 10 }),
      row('BIG', '2026-12-10', { hour: 'bmo', revenueEstimate: 1000 }),
      row('NOEST', '2026-12-10', { hour: 'bmo', revenueEstimate: null }),
      row('DMH', '2026-12-10', { hour: 'dmh' }),
    ]);
    const { items } = await service.list({ from: '2026-12-10', to: '2026-12-11' });
    expect(items.map((item) => item.symbol)).toEqual([
      'BIG',
      'SMALL',
      'NOEST',
      'DMH',
      'AMC',
      'ZZZ',
      'LATE',
    ]);
  });

  it('marca mine con los símbolos que da el repositorio', async () => {
    repository.rows.mockResolvedValue([row('AAPL', '2026-12-10'), row('MSFT', '2026-12-10')]);
    mySymbols.symbols.mockResolvedValue(new Set(['MSFT']));
    const { items } = await service.list({});
    expect(items.map((item) => [item.symbol, item.mine])).toEqual([
      ['AAPL', false],
      ['MSFT', true],
    ]);
  });

  it('sin filas no consulta favoritos ni posiciones', async () => {
    const response = await service.list({});
    expect(response.items).toEqual([]);
    expect(mySymbols.symbols).not.toHaveBeenCalled();
  });

  it('une el instrumento del catálogo o null', async () => {
    repository.rows.mockResolvedValue([
      row('BRK.B', '2026-12-10', { name: 'Berkshire Hathaway', type: 'stock' }),
      row('NOCAT', '2026-12-10', { name: null, type: null }),
    ]);
    const { items } = await service.list({});
    expect(items.find((item) => item.symbol === 'BRK.B')?.instrument).toEqual({
      name: 'Berkshire Hathaway',
      type: 'stock',
    });
    expect(items.find((item) => item.symbol === 'NOCAT')?.instrument).toBeNull();
  });

  it('coverage y state salen de la fila de estado', async () => {
    const sync: CalendarSyncRow = {
      status: 'ready',
      message: 'ignorado',
      fetchedAt: new Date('2026-12-13T20:00:00.000Z'),
      coveredFrom: new Date('2026-11-18T00:00:00.000Z'),
      coveredTo: new Date('2027-03-13T00:00:00.000Z'),
    };
    repository.sync.mockResolvedValue(sync);
    const response = await service.list({});
    expect(response.coverage).toEqual({ from: '2026-11-18', to: '2027-03-13' });
    expect(response.state).toEqual({
      status: 'ready',
      message: null,
      updatedAt: '2026-12-13T20:00:00.000Z',
      refreshing: false,
    });
  });

  it('sin fila de estado: pending y sin cobertura', async () => {
    const response = await service.list({});
    expect(response.coverage).toEqual({ from: null, to: null });
    expect(response.state.status).toBe('pending');
  });

  it('si falla la BD, el error llega tal cual (lo traduce el filtro global)', async () => {
    repository.rows.mockRejectedValue(new Error('conexión perdida'));
    await expect(service.list({})).rejects.toThrow('conexión perdida');
  });
});
