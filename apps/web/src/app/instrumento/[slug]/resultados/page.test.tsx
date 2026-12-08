// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import {
  makeEarnings,
  makeEmptyOverview,
  makeFinancials,
  makeOverview,
  makeQuarterRows,
  makeRecommendations,
} from '@/components/fundamentals/test-fixtures';
import {
  ApiError,
  getEarnings,
  getFinancials,
  getFundamentals,
  getInstrument,
  getRecommendations,
} from '@/lib/api';
import ResultadosPage, { generateMetadata } from './page';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getInstrument: vi.fn(),
  getFundamentals: vi.fn(),
  getEarnings: vi.fn(),
  getRecommendations: vi.fn(),
  getFinancials: vi.fn(),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getFundamentalsMock = vi.mocked(getFundamentals);
const getEarningsMock = vi.mocked(getEarnings);
const getRecsMock = vi.mocked(getRecommendations);
const getFinancialsMock = vi.mocked(getFinancials);

async function renderPage(slug = 'AMD') {
  const element = await ResultadosPage({ params: Promise.resolve({ slug }) });
  return render(element as ReactElement);
}

beforeEach(() => {
  getInstrumentMock
    .mockReset()
    .mockResolvedValue(makeInstrument({ symbol: 'AMD', name: 'Advanced Micro Devices' }));
  getFundamentalsMock.mockReset().mockResolvedValue(makeOverview('ready'));
  getEarningsMock.mockReset().mockResolvedValue(makeEarnings());
  getRecsMock.mockReset().mockResolvedValue(makeRecommendations());
  getFinancialsMock.mockReset().mockResolvedValue(makeFinancials(makeQuarterRows(), 'quarter'));
});

afterEach(cleanup);

describe('Resultados', () => {
  it('el título nombra el símbolo', async () => {
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'AMD' }) })).title).toBe(
      'Resultados de AMD',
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
      expect(getEarningsMock).not.toHaveBeenCalled();
    },
  );

  it('pide todo a la vez, sin caché: estado, resultados, recomendaciones y trimestres de la SEC', async () => {
    await renderPage();

    const noStore = { cache: 'no-store' };
    expect(getFundamentalsMock).toHaveBeenCalledWith('AMD', noStore);
    expect(getEarningsMock).toHaveBeenCalledWith('AMD', noStore);
    expect(getRecsMock).toHaveBeenCalledWith('AMD', noStore);
    expect(getFinancialsMock).toHaveBeenCalledWith(
      'AMD',
      { period: 'quarter', limit: 24 },
      noStore,
    );
  });

  it('muestra la tabla de BPA con la columna "BPA oficial (SEC)" cruzada con la SEC', async () => {
    await renderPage();

    const table = screen.getByRole('table', { name: 'BPA estimado y real por trimestre' });
    expect(within(table).getByRole('columnheader', { name: 'BPA oficial (SEC)' })).toBeTruthy();
    const t3 = within(table)
      .getByRole('rowheader', { name: 'T3 2026' })
      .closest('tr') as HTMLElement;
    expect([...t3.children].map((cell) => cell.textContent).slice(2)).toEqual([
      '1.97',
      '2.09',
      'Superó la estimación: +6.1%',
      '0.80',
    ]);
    expect(screen.getByText(/El BPA de los analistas \(Finnhub\) es el ajustado/)).toBeTruthy();
  });

  it('sin próxima fecha dice "Sin fecha confirmada en los próximos 30 días"', async () => {
    await renderPage();

    expect(screen.getByText('Sin fecha confirmada en los próximos 30 días')).toBeTruthy();
  });

  it('con próxima fecha la muestra', async () => {
    getEarningsMock.mockResolvedValue(
      makeEarnings({
        next: {
          fiscalYear: 2026,
          fiscalQuarter: 4,
          epsActual: null,
          epsEstimate: 1.45,
          revenueActual: null,
          revenueEstimate: null,
          reportDate: '2027-02-03',
        },
      }),
    );
    await renderPage();

    const next = screen.getByRole('region', { name: 'Próximos resultados' });
    expect(next.textContent).toContain('3 feb 2027');
    expect(next.textContent).toContain('T4 2026');
  });

  it('muestra las recomendaciones por mes con el aviso de que no son una recomendación de inversión', async () => {
    await renderPage();

    expect(screen.getByText(/No son una recomendación de inversión\./)).toBeTruthy();
    const table = screen.getByRole('table', {
      name: 'Recomendaciones de los analistas: cifras por mes',
    });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
  });
});

describe('Resultados: sin Finnhub', () => {
  it('sin resultados ni recomendaciones dice "No disponible" dos veces, sin romper la página', async () => {
    getEarningsMock.mockResolvedValue({ symbol: 'AMD', next: null, history: [] });
    getRecsMock.mockResolvedValue({ symbol: 'AMD', trends: [] });
    await renderPage();

    expect(screen.getAllByText('No disponible')).toHaveLength(2);
    expect(screen.getByRole('heading', { level: 2, name: 'Resultados' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('si los endpoints de Finnhub fallan (clave ausente), cada parte dice "No disponible"', async () => {
    getEarningsMock.mockRejectedValue(
      new ApiError(503, { statusCode: 503, message: 'Sin Finnhub' }),
    );
    getRecsMock.mockRejectedValue(new ApiError(503, { statusCode: 503, message: 'Sin Finnhub' }));
    await renderPage();

    expect(screen.getAllByText('No disponible')).toHaveLength(2);
    expect(screen.getAllByText(/vienen de Finnhub/, { selector: 'p' })).toHaveLength(2);
  });

  it('si solo faltan las recomendaciones, los resultados se ven', async () => {
    getRecsMock.mockRejectedValue(new ApiError(503));
    await renderPage();

    expect(screen.getByRole('table', { name: 'BPA estimado y real por trimestre' })).toBeTruthy();
    expect(screen.getAllByText('No disponible')).toHaveLength(1);
  });

  it('si solo faltan los resultados, las recomendaciones se ven', async () => {
    getEarningsMock.mockRejectedValue(new ApiError(503));
    await renderPage();

    expect(
      screen.getByRole('table', { name: 'Recomendaciones de los analistas: cifras por mes' }),
    ).toBeTruthy();
    expect(screen.getAllByText('No disponible')).toHaveLength(1);
  });

  it('si fallan los trimestres de la SEC, el BPA oficial queda en "—" y el resto sigue', async () => {
    getFinancialsMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    const table = screen.getByRole('table', { name: 'BPA estimado y real por trimestre' });
    const t3 = within(table)
      .getByRole('rowheader', { name: 'T3 2026' })
      .closest('tr') as HTMLElement;
    expect([...t3.children].at(-1)?.textContent).toBe('—');
  });
});

describe('Resultados: estados de carga', () => {
  it.each(['pending', 'loading'] as const)(
    '%s y sin ningún dato: descarga de la SEC',
    async (status) => {
      getFundamentalsMock.mockResolvedValue(makeEmptyOverview(status));
      getEarningsMock.mockResolvedValue({ symbol: 'AMD', next: null, history: [] });
      getRecsMock.mockResolvedValue({ symbol: 'AMD', trends: [] });
      await renderPage();

      expect(screen.getByRole('status').textContent).toContain(
        'Descargando los informes de la SEC…',
      );
      expect(screen.queryByText('No disponible')).toBeNull();
    },
  );

  it('con datos de Finnhub se muestran aunque la carga de la SEC esté en curso', async () => {
    getFundamentalsMock.mockResolvedValue(makeEmptyOverview('loading'));
    await renderPage();

    expect(screen.getByRole('table', { name: 'BPA estimado y real por trimestre' })).toBeTruthy();
    expect(screen.queryByText('Descargando los informes de la SEC…')).toBeNull();
  });

  it('si la API de fundamentales no responde: tarjeta de error', async () => {
    getFundamentalsMock.mockRejectedValue(new ApiError(0, null, { kind: 'network' }));
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain(
      'No se pudieron cargar los datos fundamentales',
    );
  });

  it('un error que no es de la API se propaga', async () => {
    getEarningsMock.mockRejectedValue(new RangeError('bug'));

    await expect(renderPage()).rejects.toThrow('bug');
  });
});
