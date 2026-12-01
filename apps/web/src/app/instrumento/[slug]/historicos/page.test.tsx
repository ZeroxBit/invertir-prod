// @vitest-environment jsdom
import type { Candle, CandlesResponse } from '@invertir/shared';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeCandle, utc } from '@/components/chart/lib/test-helpers';
import { CSV_BOM } from '@/components/instrument/lib/csv';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import { ApiError, getCandles, getInstrument } from '@/lib/api';
import HistoricosPage, { generateMetadata } from './page';

class NotFoundError extends Error {}

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFoundError('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getInstrument: vi.fn(),
  getCandles: vi.fn(),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getCandlesMock = vi.mocked(getCandles);

/** Hoy es martes 1 de diciembre de 2026. */
const NOW = new Date('2026-12-01T15:00:00Z');

/** `count` velas diarias consecutivas que terminan el 1 de diciembre de 2026, de cierre creciente. */
function dailyCandles(count: number, overrides: Partial<Candle> = {}): Candle[] {
  return Array.from({ length: count }, (_, index) => {
    const close = 100 + index;
    return makeCandle(utc(2026, 12, 1) - (count - 1 - index) * 86_400, {
      open: close - 1,
      high: close + 2,
      low: close - 2,
      close,
      volume: 1_000_000 + index * 1000,
      ...overrides,
    });
  });
}

const respond = (candles: Candle[]): CandlesResponse => ({
  symbol: 'AAPL',
  interval: '1d',
  candles,
});

type SearchParams = Record<string, string | string[] | undefined>;

async function renderPage(slug = 'AAPL', searchParams: SearchParams = {}) {
  const element = await HistoricosPage({
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(element as ReactElement);
}

const request = () => getCandlesMock.mock.calls[0];
const bodyRows = () => screen.getAllByRole('row').slice(1);
const firstCell = (row: HTMLElement) => row.querySelector('th, td')?.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  getInstrumentMock.mockReset();
  getInstrumentMock.mockResolvedValue(makeInstrument());
  getCandlesMock.mockReset();
  getCandlesMock.mockResolvedValue(respond(dailyCandles(5)));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('metadata', () => {
  it('es "Datos históricos de <símbolo>"', async () => {
    expect(await generateMetadata({ params: Promise.resolve({ slug: 'AAPL' }) })).toEqual({
      title: 'Datos históricos de AAPL',
    });
    expect(await generateMetadata({ params: Promise.resolve({ slug: 'eur_usd' }) })).toEqual({
      title: 'Datos históricos de EUR/USD',
    });
    expect(await generateMetadata({ params: Promise.resolve({ slug: '../x' }) })).toEqual({
      title: 'Datos históricos',
    });
  });
});

describe('parámetros de la URL', () => {
  it('por defecto pide las velas diarias de los últimos 3 meses, hasta el final de hoy', async () => {
    await renderPage();

    expect(request()).toEqual([
      'AAPL',
      { interval: '1d', from: '2026-09-01', to: '2026-12-01T23:59:59Z', limit: 5000 },
      { cache: 'no-store' },
    ]);
    expect(
      within(screen.getByRole('navigation', { name: 'Intervalo de las velas' }))
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') === 'true')
        .map((link) => link.textContent),
    ).toEqual(['Diario']);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('respeta interval, from y to de la URL', async () => {
    await renderPage('AAPL', { interval: '1w', from: '2025-12-01', to: '2026-06-30' });

    expect(request()?.[1]).toEqual({
      interval: '1w',
      from: '2025-12-01',
      to: '2026-06-30T23:59:59Z',
      limit: 5000,
    });
    expect(screen.getByLabelText('Desde')).toMatchObject({ value: '2025-12-01' });
    expect(screen.getByLabelText('Hasta')).toMatchObject({ value: '2026-06-30' });
  });

  it('con parámetros inválidos usa los de por defecto y avisa, sin romperse', async () => {
    await renderPage('AAPL', { interval: '5m', from: '2026-02-30', to: 'hoy', page: '-3' });

    expect(request()?.[1]).toEqual({
      interval: '1d',
      from: '2026-09-01',
      to: '2026-12-01T23:59:59Z',
      limit: 5000,
    });
    expect(screen.getByRole('status').textContent).toContain('no eran válidos');
    expect(bodyRows().length).toBeGreaterThan(0);
  });

  it('un from posterior a to vuelve al periodo por defecto', async () => {
    await renderPage('AAPL', { from: '2026-06-01', to: '2026-01-01' });

    expect(request()?.[1]).toMatchObject({ from: '2026-09-01' });
    expect(screen.getByRole('status')).toBeTruthy();
  });

  it('el atajo activo es el del periodo (3M por defecto, 1A si se elige)', async () => {
    const view = await renderPage();
    const active = () =>
      within(screen.getByRole('navigation', { name: 'Periodo' }))
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-current') === 'true')
        .map((link) => link.textContent);
    expect(active()).toEqual(['3M']);
    view.unmount();

    await renderPage('AAPL', { from: '2025-12-01', to: '2026-12-01' });
    expect(active()).toEqual(['1A']);
  });
});

describe('tabla', () => {
  it('muestra las velas de la más reciente a la más antigua, con las columnas del encargo', async () => {
    await renderPage();

    const table = screen.getByRole('table');
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((header) => header.textContent),
    ).toEqual(['Fecha', 'Apertura', 'Máximo', 'Mínimo', 'Cierre', 'Cambio %', 'Volumen']);
    expect(bodyRows().map(firstCell)).toEqual([
      '1 dic 2026',
      '30 nov 2026',
      '29 nov 2026',
      '28 nov 2026',
      '27 nov 2026',
    ]);
  });

  it('el cambio % va contra el cierre anterior y la vela más antigua no tiene', async () => {
    await renderPage();

    const rows = bodyRows();
    const change = (row: HTMLElement) => row.querySelectorAll('td')[4]?.textContent;
    // cierre 104 contra 103
    expect(change(rows[0]!)).toBe('Sube: +0.97%');
    expect(change(rows[4]!)).toBe('—');
  });

  it('en una divisa (volumen 0) no hay columna de volumen ni resumen de volumen', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    getCandlesMock.mockResolvedValue(respond(dailyCandles(5, { volume: 0 })));
    await renderPage('EUR_USD');

    expect(getCandlesMock.mock.calls[0]?.[0]).toBe('EUR/USD');
    expect(screen.queryByRole('columnheader', { name: 'Volumen' })).toBeNull();
    expect(screen.queryByText('Volumen medio')).toBeNull();
  });

  it('muestra el resumen del periodo', async () => {
    await renderPage();

    const summary = screen.getByLabelText('Resumen del periodo');
    expect(within(summary).getByText('Cambio en el periodo')).toBeTruthy();
    expect(within(summary).getByText('Máximo')).toBeTruthy();
    expect(within(summary).getByText('Mínimo')).toBeTruthy();
    expect(within(summary).getByText('Volumen medio')).toBeTruthy();
  });

  it('indica la divisa de los precios', async () => {
    await renderPage();
    expect(screen.getByText(/Precios en USD\./)).toBeTruthy();
  });
});

describe('paginación', () => {
  beforeEach(() => {
    getCandlesMock.mockResolvedValue(respond(dailyCandles(120)));
  });

  it('muestra 50 filas por página, las más recientes primero', async () => {
    await renderPage();

    expect(bodyRows()).toHaveLength(50);
    expect(firstCell(bodyRows()[0]!)).toBe('1 dic 2026');
    expect(screen.getByText('Mostrando 1–50 de 120 sesiones')).toBeTruthy();
  });

  it('la página 3 trae las 20 filas restantes y las más antiguas', async () => {
    await renderPage('AAPL', { page: '3' });

    expect(bodyRows()).toHaveLength(20);
    expect(screen.getByText('Mostrando 101–120 de 120 sesiones')).toBeTruthy();
    // 120 velas diarias que terminan el 1 de dic: la más antigua es el 4 de agosto
    expect(firstCell(bodyRows()[19]!)).toBe('4 ago 2026');
  });

  it('una página fuera de rango muestra la última', async () => {
    await renderPage('AAPL', { page: '99' });

    expect(bodyRows()).toHaveLength(20);
    expect(
      screen.getByRole('navigation', { name: 'Paginación' }).querySelector('[aria-current=page]')
        ?.textContent,
    ).toBe('3');
  });

  it('los enlaces de página llevan el estado de la URL', async () => {
    await renderPage('AAPL', { interval: '1w', from: '2026-01-01', to: '2026-12-01', page: '2' });

    const nav = screen.getByRole('navigation', { name: 'Paginación' });
    expect(within(nav).getByRole('link', { name: 'Página 1' }).getAttribute('href')).toBe(
      '/instrumento/AAPL/historicos?interval=1w&from=2026-01-01&to=2026-12-01',
    );
    expect(within(nav).getByRole('link', { name: 'Página 3' }).getAttribute('href')).toBe(
      '/instrumento/AAPL/historicos?interval=1w&from=2026-01-01&to=2026-12-01&page=3',
    );
  });

  it('con 5000 velas avisa de que se muestran las últimas 5000', async () => {
    getCandlesMock.mockResolvedValue(respond(dailyCandles(5000)));
    await renderPage('AAPL', { from: '1970-01-01' });

    expect(screen.getByText(/más de 5000 velas/)).toBeTruthy();
  });
});

describe('descarga CSV', () => {
  const createObjectURL = vi.fn((blob: Blob) => (void blob, 'blob:csv'));
  let downloads: string[];

  beforeEach(() => {
    downloads = [];
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    createObjectURL.mockClear();
  });

  it('el nombre es SÍMBOLO_intervalo_desde_hasta.csv', async () => {
    await renderPage();

    expect(screen.getByRole('button', { name: 'Descargar CSV' }).getAttribute('title')).toBe(
      'AAPL_diario_2026-09-01_2026-12-01.csv',
    );
  });

  it('el nombre de un par usa el slug y el del intervalo elegido', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    await renderPage('EUR_USD', { interval: '1M', from: '2025-12-01', to: '2026-12-01' });

    expect(screen.getByRole('button', { name: 'Descargar CSV' }).getAttribute('title')).toBe(
      'EUR_USD_mensual_2025-12-01_2026-12-01.csv',
    );
  });

  it('con Máx el nombre lleva la fecha de la primera vela, no 1970', async () => {
    await renderPage('AAPL', { from: '1970-01-01' });

    expect(screen.getByRole('button', { name: 'Descargar CSV' }).getAttribute('title')).toBe(
      'AAPL_diario_2026-11-27_2026-12-01.csv',
    );
  });

  it('el archivo descargado trae el BOM, las columnas en español y todas las velas en orden cronológico', async () => {
    getCandlesMock.mockResolvedValue(respond(dailyCandles(120)));
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));

    expect(downloads).toEqual(['AAPL_diario_2026-09-01_2026-12-01.csv']);
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    expect(text.startsWith(CSV_BOM)).toBe(true);
    const lines = text.slice(1).split('\r\n');
    expect(lines[0]).toBe('Fecha,Apertura,Máximo,Mínimo,Cierre,Cambio %,Volumen');
    // las 120 velas (no solo las 50 de la página), de la más antigua a la más reciente
    expect(lines).toHaveLength(1 + 120 + 1);
    expect(lines[1]).toBe('2026-08-04,99,102,98,100,,1000000');
    expect(lines[120]).toBe('2026-12-01,218,221,217,219,0.46,1119000');
  });

  it('sin volumen el CSV omite esa columna', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    getCandlesMock.mockResolvedValue(respond(dailyCandles(3, { volume: 0 })));
    await renderPage('EUR_USD');

    fireEvent.click(screen.getByRole('button', { name: 'Descargar CSV' }));

    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    const text = await blob.text();
    expect(text.split('\r\n')[0]).toContain('Cambio %');
    expect(text).not.toContain('Volumen');
  });
});

describe('estados vacíos y errores', () => {
  it('sin seguimiento no pide velas y lo explica', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ tracked: false, quote: null, stats: null }),
    );
    await renderPage();

    expect(getCandlesMock).not.toHaveBeenCalled();
    expect(screen.getByText('No hay datos históricos de este instrumento')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Descargar CSV' })).toBeNull();
  });

  it('sin velas en el periodo muestra un estado vacío, con los filtros y sin descarga', async () => {
    getCandlesMock.mockResolvedValue(respond([]));
    await renderPage();

    expect(screen.getByText('No hay datos en este periodo')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Descargar CSV' })).toBeNull();
    expect(screen.getByRole('navigation', { name: 'Periodo' })).toBeTruthy();
  });

  it('si la API de velas falla, muestra un error con "Reintentar" sin romper la ficha', async () => {
    getCandlesMock.mockRejectedValue(
      new ApiError(0, null, { kind: 'network', message: 'No se pudo conectar con la API' }),
    );
    await renderPage();

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('No se pudieron cargar los datos históricos');
    expect(within(alert).getByRole('button', { name: 'Reintentar' })).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('un error que no es de la API llega al límite de errores', async () => {
    const failure = new TypeError('bug');
    getCandlesMock.mockRejectedValue(failure);

    await expect(renderPage()).rejects.toBe(failure);
  });

  it('un slug inválido o inexistente da 404', async () => {
    await expect(renderPage('no es un símbolo')).rejects.toThrow(NotFoundError);
    getInstrumentMock.mockRejectedValue(new ApiError(404));
    await expect(renderPage('ZZZZ')).rejects.toThrow(NotFoundError);
  });
});
