// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import {
  makeEmptyOverview,
  makeFinancials,
  makeOverview,
  makeProfile,
  makeRatios,
  makeRatiosHistory,
  makeRow,
} from '@/components/fundamentals/test-fixtures';
import {
  ApiError,
  getFinancials,
  getFundamentals,
  getInstrument,
  getRatiosHistory,
} from '@/lib/api';
import RatiosPage, { generateMetadata } from './page';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getInstrument: vi.fn(),
  getFinancials: vi.fn(),
  getFundamentals: vi.fn(),
  getRatiosHistory: vi.fn(),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getFinancialsMock = vi.mocked(getFinancials);
const getFundamentalsMock = vi.mocked(getFundamentals);
const getHistoryMock = vi.mocked(getRatiosHistory);

/** Cuatro trimestres (el más reciente primero) con flujo de efectivo; `cashflow` pisa el de uno. */
function quarters(cashflow: Record<number, Record<string, number | null>> = {}) {
  return [
    [2026, 'Q3'],
    [2026, 'Q2'],
    [2026, 'Q1'],
    [2025, 'Q4'],
  ].map(([year, quarter], index) =>
    makeRow(year as number, quarter as 'Q1', {
      cashflow: { operatingCashFlow: 2_000_000_000, ...cashflow[index] },
    }),
  );
}

async function renderPage(slug = 'AMD', searchParams: Record<string, string | undefined> = {}) {
  const element = await RatiosPage({
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(element as ReactElement);
}

const value = (key: string) =>
  document.querySelector(`[data-ratio="${key}"] dd[data-tone]`)?.textContent;

beforeEach(() => {
  getInstrumentMock
    .mockReset()
    .mockResolvedValue(makeInstrument({ symbol: 'AMD', name: 'Advanced Micro Devices' }));
  getFundamentalsMock.mockReset().mockResolvedValue(makeOverview('ready'));
  // Los cuatro últimos trimestres de AMD: con flujo de efectivo informado y sin dividendos.
  getFinancialsMock.mockReset().mockResolvedValue(makeFinancials(quarters(), 'quarter'));
  getHistoryMock.mockReset().mockImplementation(async (_s, period) => makeRatiosHistory(period));
});

afterEach(cleanup);

describe('Ratios', () => {
  it('el título nombra el símbolo', async () => {
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'AMD' }) })).title).toBe(
      'Ratios de AMD',
    );
  });

  it.each([
    ['un ETF', makeInstrument({ symbol: 'SPY', type: 'etf' }), 'SPY'],
    ['una divisa', makeForex(), 'EUR_USD'],
  ])(
    'en %s dice que solo las acciones tienen datos fundamentales',
    async (_n, instrument, slug) => {
      getInstrumentMock.mockResolvedValue(instrument);
      await renderPage(slug);

      expect(screen.getByRole('note').textContent).toContain(
        'Solo las acciones presentan datos fundamentales',
      );
      expect(getFundamentalsMock).not.toHaveBeenCalled();
    },
  );

  it('pide el estado y el histórico a la vez, sin caché', async () => {
    await renderPage();

    expect(getFundamentalsMock).toHaveBeenCalledWith('AMD', { cache: 'no-store' });
    expect(getHistoryMock).toHaveBeenCalledWith('AMD', 'annual', { cache: 'no-store' });
  });

  it('muestra las tarjetas por grupo con el precio usado y su origen', async () => {
    await renderPage();

    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual([
      'Valoración',
      'Rentabilidad',
      'Solidez',
      'Dividendo',
      'Crecimiento',
      'Evolución',
    ]);
    expect(screen.getByText(/Ratios calculados con el precio de/)).toBeTruthy();
    expect(screen.getByText(/\(cotización del/)).toBeTruthy();
    expect(value('pe')).toBe('46.7×');
    expect(value('netMargin')).toBe('16.8%');
  });

  it('con priceSource = profile dice "precio real según Finnhub"', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeOverview('ready', {
        ratios: makeRatios({ priceSource: 'profile', price: 95.72, asOf: null }),
      }),
    );
    await renderPage();

    expect(screen.getByText(/\(precio real según Finnhub\)/)).toBeTruthy();
    expect(screen.queryByText(/implícito/)).toBeNull();
  });

  it('con priceSource = profile y fecha: "precio real según Finnhub, del <fecha>"', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeOverview('ready', {
        ratios: makeRatios({
          priceSource: 'profile',
          price: 317.54,
          asOf: '2026-12-07T21:22:41.421Z',
        }),
      }),
    );
    await renderPage();

    expect(screen.getByText(/precio real según Finnhub, del/)).toBeTruthy();
  });

  it('pide los 4 últimos trimestres para saber si hay dividendos, sin caché', async () => {
    await renderPage();

    expect(getFinancialsMock).toHaveBeenCalledWith(
      'AMD',
      { period: 'quarter', limit: 4 },
      { cache: 'no-store' },
    );
  });

  it('sin dividendos en los 4 últimos trimestres, los ratios de dividendo lo dicen (no "—")', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeOverview('ready', { ratios: makeRatios({ dividendYield: null, payoutRatio: null }) }),
    );
    await renderPage();

    expect(value('dividendYield')).toBe('Sin dividendos en los últimos 12 meses');
    expect(value('payoutRatio')).toBe('Sin dividendos en los últimos 12 meses');
  });

  it('si un trimestre sí pagó dividendos, sigue la raya', async () => {
    getFinancialsMock.mockResolvedValue(
      makeFinancials(quarters({ 2: { dividendsPaid: 300_000_000 } }), 'quarter'),
    );
    await renderPage();

    expect(value('dividendYield')).toBe('—');
    expect(value('payoutRatio')).toBe('—');
  });

  it('con menos de 4 trimestres no se sabe: raya', async () => {
    getFinancialsMock.mockResolvedValue(makeFinancials(quarters().slice(0, 3), 'quarter'));
    await renderPage();

    expect(value('dividendYield')).toBe('—');
  });

  it('si los trimestres no traen flujo de efectivo, es un dato que falta: raya', async () => {
    getFinancialsMock.mockResolvedValue(
      makeFinancials(
        quarters({ 0: { operatingCashFlow: null }, 1: { operatingCashFlow: null } }),
        'quarter',
      ),
    );
    await renderPage();

    expect(value('dividendYield')).toBe('—');
  });

  it('si falla la petición de los trimestres, las tarjetas se muestran igual con raya', async () => {
    getFinancialsMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    expect(value('pe')).toBe('46.7×');
    expect(value('dividendYield')).toBe('—');
  });

  it('un P/E nulo con pérdidas dice "No aplica (pérdidas)"', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeOverview('ready', { ratios: makeRatios({ pe: null, netMargin: -0.3, roe: -0.4 }) }),
    );
    await renderPage();

    expect(value('pe')).toBe('No aplica (pérdidas)');
  });

  it('una entidad financiera explica por qué faltan deuda/capital y EV/EBITDA', async () => {
    getInstrumentMock.mockResolvedValue(makeInstrument({ symbol: 'JPM', name: 'JPMorgan Chase' }));
    getFundamentalsMock.mockResolvedValue(
      makeOverview('ready', {
        profile: makeProfile({ isFinancial: true, legalName: 'JPMORGAN CHASE & CO' }),
        ratios: makeRatios({ debtToEquity: null, evEbitda: null, grossMargin: null }),
      }),
    );
    await renderPage('JPM');

    expect(screen.getByRole('note').textContent).toContain('entidad financiera');
    expect(value('debtToEquity')).toBe('No aplica');
    expect(value('evEbitda')).toBe('No aplica');
  });

  it('los gráficos del histórico: márgenes, ROE y ROA y deuda / capital', async () => {
    await renderPage();

    const titles = [
      ...document.querySelectorAll('[data-charts="ratios"] figcaption > span:first-child'),
    ].map((node) => node.textContent);
    expect(titles).toEqual(['Márgenes', 'ROE y ROA', 'Deuda / capital contable']);
  });

  it('el histórico es anual por defecto y el selector pide el trimestral', async () => {
    await renderPage();

    const nav = within(screen.getByRole('navigation', { name: 'Periodo de los gráficos' }));
    expect(
      nav
        .getAllByRole('link')
        .map((l) => [l.textContent, l.getAttribute('href'), l.getAttribute('aria-current')]),
    ).toEqual([
      ['Anual', '/instrumento/AMD/ratios', 'true'],
      ['Trimestral', '/instrumento/AMD/ratios?periodo=trimestral', null],
    ]);
  });

  it('?periodo=trimestral pide el histórico trimestral', async () => {
    await renderPage('AMD', { periodo: 'trimestral' });

    expect(getHistoryMock).toHaveBeenCalledWith('AMD', 'quarter', { cache: 'no-store' });
  });

  it('si falla el histórico, las tarjetas siguen y el apartado de evolución no sale', async () => {
    getHistoryMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    expect(value('pe')).toBe('46.7×');
    expect(screen.queryByRole('heading', { name: 'Evolución' })).toBeNull();
  });

  it('en un banco el gráfico de deuda no se dibuja (el ratio no existe)', async () => {
    getHistoryMock.mockResolvedValue({
      ...makeRatiosHistory(),
      points: makeRatiosHistory().points.map((point) => ({ ...point, debtToEquity: null })),
    });
    await renderPage();

    const titles = [
      ...document.querySelectorAll('[data-charts="ratios"] figcaption > span:first-child'),
    ].map((node) => node.textContent);
    expect(titles).toEqual(['Márgenes', 'ROE y ROA']);
  });
});

describe('Ratios: estados de carga', () => {
  it.each(['pending', 'loading'] as const)('%s sin datos: descarga de la SEC', async (status) => {
    getFundamentalsMock.mockResolvedValue(makeEmptyOverview(status));
    await renderPage();

    expect(screen.getByRole('status').textContent).toContain('Descargando los informes de la SEC…');
  });

  it('con datos y estado pending se muestran los ratios', async () => {
    getFundamentalsMock.mockResolvedValue(makeOverview('pending'));
    await renderPage();

    expect(value('pe')).toBe('46.7×');
    expect(screen.queryByText('Descargando los informes de la SEC…')).toBeNull();
  });

  it('unavailable: el mensaje de la API', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeEmptyOverview('unavailable', 'No presenta ante la SEC.'),
    );
    await renderPage();

    expect(screen.getByText('No presenta ante la SEC.')).toBeTruthy();
  });

  it('error: el mensaje y el reintento', async () => {
    getFundamentalsMock.mockResolvedValue(makeEmptyOverview('error', 'Fallo al descargar.'));
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain('Fallo al descargar.');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });

  it('si la API no responde: tarjeta de error', async () => {
    getFundamentalsMock.mockRejectedValue(new ApiError(0, null, { kind: 'network' }));
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain(
      'No se pudieron cargar los datos fundamentales',
    );
  });
});
