// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import {
  makeAnnualRows,
  makeEmptyOverview,
  makeFinancials,
  makeOverview,
  makeQuarterRows,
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
import FinanzasPage, { generateMetadata } from './page';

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
  getFundamentals: vi.fn(),
  getFinancials: vi.fn(),
  getRatiosHistory: vi.fn(),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getFundamentalsMock = vi.mocked(getFundamentals);
const getFinancialsMock = vi.mocked(getFinancials);
const getHistoryMock = vi.mocked(getRatiosHistory);

const AMD = () =>
  makeInstrument({ symbol: 'AMD', name: 'Advanced Micro Devices', currency: 'USD' });
type SearchParams = Record<string, string | string[] | undefined>;

async function renderPage(slug = 'AMD', searchParams: SearchParams = {}) {
  const element = await FinanzasPage({
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(element as ReactElement);
}

const selector = (name: string) => within(screen.getByRole('navigation', { name }));
const current = (name: string) =>
  selector(name)
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'true')
    .map((link) => link.textContent);

beforeEach(() => {
  getInstrumentMock.mockReset().mockResolvedValue(AMD());
  getFundamentalsMock.mockReset().mockResolvedValue(makeOverview('ready'));
  getFinancialsMock
    .mockReset()
    .mockImplementation(async (_symbol, query) =>
      query?.period === 'quarter'
        ? makeFinancials(makeQuarterRows(), 'quarter')
        : makeFinancials(makeAnnualRows(), 'annual'),
    );
});

beforeEach(() => {
  getHistoryMock.mockReset().mockImplementation(async (_s, period) => makeRatiosHistory(period));
});

afterEach(cleanup);

describe('generateMetadata', () => {
  it('el título nombra el símbolo', async () => {
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'AMD' }) })).title).toBe(
      'Finanzas de AMD',
    );
    expect((await generateMetadata({ params: Promise.resolve({ slug: '../x' }) })).title).toBe(
      'Finanzas',
    );
  });
});

describe('Finanzas: solo acciones', () => {
  it.each([
    ['un ETF', makeInstrument({ symbol: 'SPY', type: 'etf' }), 'SPY'],
    ['una divisa', makeForex(), 'EUR_USD'],
  ])(
    'en %s dice que solo las acciones presentan datos fundamentales, sin error',
    async (_n, instrument, slug) => {
      getInstrumentMock.mockResolvedValue(instrument);
      await renderPage(slug);

      expect(screen.getByRole('note').textContent).toContain(
        'Solo las acciones presentan datos fundamentales',
      );
      expect(screen.queryByRole('alert')).toBeNull();
      expect(getFundamentalsMock).not.toHaveBeenCalled();
      expect(getFinancialsMock).not.toHaveBeenCalled();
    },
  );

  it('un instrumento que no existe da 404', async () => {
    getInstrumentMock.mockRejectedValue(new ApiError(404));

    await expect(renderPage('ZZZZ')).rejects.toThrow(NotFoundError);
  });
});

describe('Finanzas: datos', () => {
  it('pide a la vez el estado de la carga y los estados financieros, sin caché', async () => {
    let finish: () => void = () => {};
    getFinancialsMock.mockReturnValue(
      new Promise((resolve) => {
        finish = () => resolve(makeFinancials());
      }),
    );

    const pending = FinanzasPage({
      params: Promise.resolve({ slug: 'AMD' }),
      searchParams: Promise.resolve({}),
    });
    await vi.waitFor(() => expect(getFinancialsMock).toHaveBeenCalled());
    // Los estados siguen pendientes y el estado de la carga ya se pidió: van a la vez.
    expect(getFundamentalsMock).toHaveBeenCalledWith('AMD', { cache: 'no-store' });
    finish();
    render((await pending) as ReactElement);

    expect(getFinancialsMock).toHaveBeenCalledWith(
      'AMD',
      { period: 'annual' },
      { cache: 'no-store' },
    );
  });

  it('por defecto: estado de resultados anual, con título, tabla y gráficos', async () => {
    await renderPage();

    expect(screen.getByRole('heading', { level: 2, name: 'Finanzas' })).toBeTruthy();
    expect(
      screen.getByRole('heading', { level: 3, name: 'Estado de resultados · Anual' }),
    ).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Estado de resultados anual de AMD' })).toBeTruthy();
    expect(document.querySelector('[data-charts="income"]')).not.toBeNull();
    expect(current('Estado financiero')).toEqual(['Resultados']);
    expect(current('Periodo')).toEqual(['Anual']);
  });

  it('los selectores son enlaces con el estado y el periodo en la URL', async () => {
    await renderPage();

    const states = selector('Estado financiero').getAllByRole('link');
    expect(states.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Resultados', '/instrumento/AMD/finanzas'],
      ['Balance', '/instrumento/AMD/finanzas?estado=balance'],
      ['Flujo de efectivo', '/instrumento/AMD/finanzas?estado=flujo'],
    ]);
    const periods = selector('Periodo').getAllByRole('link');
    expect(periods.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Anual', '/instrumento/AMD/finanzas'],
      ['Trimestral', '/instrumento/AMD/finanzas?periodo=trimestral'],
    ]);
  });

  it('?estado=balance&periodo=trimestral pide los trimestres y muestra el balance', async () => {
    await renderPage('AMD', { estado: 'balance', periodo: 'trimestral' });

    expect(getFinancialsMock).toHaveBeenCalledWith(
      'AMD',
      { period: 'quarter' },
      { cache: 'no-store' },
    );
    expect(screen.getByRole('table', { name: 'Balance general trimestral de AMD' })).toBeTruthy();
    expect(current('Estado financiero')).toEqual(['Balance']);
    expect(current('Periodo')).toEqual(['Trimestral']);
    // Los enlaces conservan lo que no se cambia.
    expect(
      selector('Estado financiero')
        .getByRole('link', { name: 'Flujo de efectivo' })
        .getAttribute('href'),
    ).toBe('/instrumento/AMD/finanzas?estado=flujo&periodo=trimestral');
    expect(selector('Periodo').getByRole('link', { name: 'Anual' }).getAttribute('href')).toBe(
      '/instrumento/AMD/finanzas?estado=balance',
    );
  });

  it.each([
    ['resultados', 'income', 'Estado de resultados'],
    ['balance', 'balance', 'Balance general'],
    ['flujo', 'cashflow', 'Flujo de efectivo'],
  ])('estado=%s muestra los gráficos de %s', async (estado, charts, title) => {
    await renderPage('AMD', { estado });

    expect(document.querySelector(`[data-charts="${charts}"]`)).not.toBeNull();
    expect(screen.getByRole('table', { name: `${title} anual de AMD` })).toBeTruthy();
  });

  it('parámetros inválidos: usa los de por defecto y avisa', async () => {
    await renderPage('AMD', { estado: 'x', periodo: 'y' });

    expect(getFinancialsMock).toHaveBeenCalledWith(
      'AMD',
      { period: 'annual' },
      { cache: 'no-store' },
    );
    expect(screen.getByRole('status').textContent).toContain('no era válido');
    expect(screen.getByRole('table', { name: 'Estado de resultados anual de AMD' })).toBeTruthy();
  });

  it('dice que los importes van "En millones de USD" y los por acción con 2 decimales', async () => {
    await renderPage();

    expect(screen.getByText(/En millones de USD, salvo los importes por acción/)).toBeTruthy();
    expect(screen.getByText(/con 2 decimales/)).toBeTruthy();
  });

  it('indica cuántas partidas se ocultaron por no tener datos', async () => {
    await renderPage();

    expect(screen.getByText('Se ocultan 5 partidas sin datos en ningún periodo.')).toBeTruthy();
  });

  it('con una sola partida oculta lo dice en singular', async () => {
    const complete = makeRow(2025, 'FY', {
      income: Object.fromEntries(
        [
          'revenue',
          'costOfRevenue',
          'grossProfit',
          'researchAndDevelopment',
          'sellingGeneralAdmin',
          'operatingIncome',
          'interestExpense',
          'pretaxIncome',
          'incomeTax',
          'netIncome',
          'epsBasic',
          'epsDiluted',
        ].map((key) => [key, 1_000_000]),
      ),
    });
    getFinancialsMock.mockResolvedValue(makeFinancials([complete]));
    await renderPage();

    expect(screen.getByText('Se oculta 1 partida sin datos en ningún periodo.')).toBeTruthy();
  });

  it('si no se oculta ninguna no dice nada', async () => {
    const complete = makeRow(2025, 'FY', {
      income: Object.fromEntries(
        [
          'revenue',
          'costOfRevenue',
          'grossProfit',
          'researchAndDevelopment',
          'sellingGeneralAdmin',
          'operatingIncome',
          'interestExpense',
          'pretaxIncome',
          'incomeTax',
          'netIncome',
          'epsBasic',
          'epsDiluted',
          'sharesDiluted',
        ].map((key) => [key, 1_000_000]),
      ),
    });
    getFinancialsMock.mockResolvedValue(makeFinancials([complete]));
    await renderPage();

    expect(screen.queryByText(/sin datos en ningún periodo/)).toBeNull();
  });

  it('con trimestres derivados explica "Calculado a partir de los acumulados"', async () => {
    await renderPage('AMD', { periodo: 'trimestral' });

    expect(screen.getByText(/\* Calculado a partir de los acumulados/)).toBeTruthy();
    expect(screen.getByText(/el cuarto, el año completo menos los tres primeros/)).toBeTruthy();
  });

  it('con periodos anuales no habla de derivados', async () => {
    await renderPage();

    expect(screen.queryByText(/Calculado a partir de los acumulados/)).toBeNull();
  });

  it('cita la fuente (SEC) y avisa de que el BPA y el dividendo antiguos no se ajustan por splits', async () => {
    await renderPage();

    expect(screen.getByText(/Fuente: informes oficiales presentados a la SEC/)).toBeTruthy();
    expect(screen.getByText(/no se ajustan por divisiones de acciones/)).toBeTruthy();
  });

  it('los gráficos usan los mismos números que la tabla', async () => {
    await renderPage();

    const chart = screen.getByRole('table', { name: 'Ingresos y utilidad neta' });
    const revenue = within(chart)
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.children[1]?.textContent);
    expect(revenue).toEqual(['22,680 M', '25,785 M', '34,639 M']);
    const table = screen.getByRole('table', { name: 'Estado de resultados anual de AMD' });
    const tableRevenue = [
      ...within(table)
        .getByRole('rowheader', { name: 'Ingresos' })
        .closest('tr')!
        .querySelectorAll('td'),
    ].map((cell) => cell.textContent);
    expect(tableRevenue).toEqual(['34,639', '25,785', '22,680']);
  });

  it('todos los importes de la tabla llevan los mismos decimales (enteros si hay miles de millones)', async () => {
    await renderPage();

    const table = screen.getByRole('table', { name: 'Estado de resultados anual de AMD' });
    const interest = within(table)
      .getByRole('rowheader', { name: 'Gastos por intereses' })
      .closest('tr')!;
    // 85.6 millones, redondeado como el resto: sin un decimal suelto.
    expect([...interest.querySelectorAll('td')].map((cell) => cell.textContent)).toEqual([
      '86',
      '—',
      '—',
    ]);
  });

  it('en una empresa pequeña (menos de 1,000 millones) todos llevan un decimal, también en el gráfico', async () => {
    getFinancialsMock.mockResolvedValue(
      makeFinancials(
        [
          makeRow(2025, 'FY', { income: { revenue: 850_000_000, netIncome: 92_000_000 } }),
          makeRow(2024, 'FY', { income: { revenue: 700_000_000, netIncome: 34_500_000 } }),
        ],
        'annual',
      ),
    );
    await renderPage();

    const table = screen.getByRole('table', { name: 'Estado de resultados anual de AMD' });
    const cellsOf = (label: string) =>
      [
        ...within(table)
          .getByRole('rowheader', { name: label })
          .closest('tr')!
          .querySelectorAll('td'),
      ].map((cell) => cell.textContent);
    expect(cellsOf('Ingresos')).toEqual(['850.0', '700.0']);
    expect(cellsOf('Utilidad neta')).toEqual(['92.0', '34.5']);
    const chart = within(screen.getByRole('table', { name: 'Ingresos y utilidad neta' }));
    expect(
      chart
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.children[2]?.textContent?.replaceAll('\u00a0', ' ')),
    ).toEqual(['34.5 M', '92.0 M']);
  });
});

describe('Finanzas: estados de carga', () => {
  it.each(['pending', 'loading'] as const)(
    '%s sin datos: "Descargando los informes de la SEC…"',
    async (status) => {
      getFundamentalsMock.mockResolvedValue(makeEmptyOverview(status));
      getFinancialsMock.mockResolvedValue(makeFinancials([]));
      await renderPage();

      expect(screen.getByRole('status').textContent).toContain(
        'Descargando los informes de la SEC…',
      );
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.getByRole('heading', { level: 2, name: 'Finanzas' })).toBeTruthy();
    },
  );

  it('si el endpoint de estados falla mientras se descarga, también muestra la descarga', async () => {
    getFundamentalsMock.mockResolvedValue(makeEmptyOverview('loading'));
    getFinancialsMock.mockRejectedValue(new ApiError(404));
    await renderPage();

    expect(screen.getByRole('status').textContent).toContain('Descargando los informes de la SEC…');
  });

  it('con datos se muestran siempre, aunque se estén refrescando', async () => {
    getFundamentalsMock.mockResolvedValue(makeOverview('loading'));
    await renderPage();

    expect(screen.getByRole('table', { name: 'Estado de resultados anual de AMD' })).toBeTruthy();
    expect(screen.getByText('Actualizando los informes de la SEC…')).toBeTruthy();
    expect(screen.queryByText('Descargando los informes de la SEC…')).toBeNull();
  });

  it('unavailable: el mensaje de la API', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeEmptyOverview(
        'unavailable',
        'Esta empresa presenta sus informes bajo IFRS (formulario 20-F).',
      ),
    );
    getFinancialsMock.mockResolvedValue(makeFinancials([]));
    await renderPage();

    expect(screen.getByText(/formulario 20-F/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('error: el mensaje de la API y un botón de reintento', async () => {
    getFundamentalsMock.mockResolvedValue(makeEmptyOverview('error', 'La SEC no respondió.'));
    getFinancialsMock.mockResolvedValue(makeFinancials([]));
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain('La SEC no respondió.');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });

  it('listo pero sin estados de este periodo: lo explica', async () => {
    getFinancialsMock.mockResolvedValue(makeFinancials([], 'quarter'));
    await renderPage('AMD', { periodo: 'trimestral' });

    expect(screen.getByText('Todavía no hay estados financieros de este periodo.')).toBeTruthy();
  });
});

describe('Finanzas: la API falla', () => {
  it.each([
    ['no responde', new ApiError(0, null, { kind: 'network' })],
    ['responde 500', new ApiError(500, { statusCode: 500, message: 'x' })],
  ])('si %s muestra una tarjeta de error con reintento', async (_name, error) => {
    getFundamentalsMock.mockRejectedValue(error);
    await renderPage();

    expect(screen.getByRole('alert').textContent).toContain(
      'No se pudieron cargar los datos fundamentales',
    );
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();
  });

  it('si los estados fallan con la carga ya lista, también es un error', async () => {
    getFinancialsMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('un error que no es de la API (fallo de programación) se propaga', async () => {
    getFundamentalsMock.mockRejectedValue(new RangeError('bug'));

    await expect(renderPage()).rejects.toThrow('bug');
  });
});

describe('Finanzas: móvil', () => {
  it('la tabla tiene su propio scroll con la primera columna fija y los selectores no desbordan', async () => {
    await renderPage();

    const table = screen.getByRole('table', { name: 'Estado de resultados anual de AMD' });
    expect(table.parentElement?.className).toContain('overflow-x-auto');
    expect(table.parentElement?.className).toContain('relative');
    for (const name of ['Estado financiero', 'Periodo']) {
      const nav = screen.getByRole('navigation', { name });
      expect(nav.className).toContain('overflow-x-auto');
      expect(nav.className).toContain('max-w-full');
    }
  });
});

describe('Finanzas: márgenes del estado de resultados (histórico de ratios)', () => {
  const chartTitles = () =>
    [...document.querySelectorAll('[data-charts] figcaption > span:first-child')].map(
      (node) => node.textContent,
    );

  it('pide el histórico de ratios del mismo periodo, sin caché, solo en el estado de resultados', async () => {
    await renderPage();
    expect(getHistoryMock).toHaveBeenCalledWith('AMD', 'annual', { cache: 'no-store' });

    cleanup();
    getHistoryMock.mockClear();
    await renderPage('AMD', { periodo: 'trimestral' });
    expect(getHistoryMock).toHaveBeenCalledWith('AMD', 'quarter', { cache: 'no-store' });

    cleanup();
    getHistoryMock.mockClear();
    await renderPage('AMD', { estado: 'balance' });
    await renderPage('AMD', { estado: 'flujo' });
    expect(getHistoryMock).not.toHaveBeenCalled();
  });

  it('el gráfico de márgenes usa los valores del histórico (los de la pestaña Ratios)', async () => {
    await renderPage();

    const table = screen.getByRole('table', { name: 'Márgenes' });
    const rows = within(table)
      .getAllByRole('row')
      .slice(1)
      .map((row) => [...row.children].map((cell) => cell.textContent));
    // makeRatiosHistory: margen bruto 46 %, 49 % y 50 %; operativo 10 %; neto 8 %.
    expect(rows).toEqual([
      ['2023', '46.0%', '10.0%', '8.0%'],
      ['2024', '49.0%', '10.0%', '8.0%'],
      ['2025', '50.0%', '10.0%', '8.0%'],
    ]);
  });

  it('una empresa que no declara la utilidad bruta (WMT): la tabla se queda con lo declarado y el gráfico muestra el margen deducido', async () => {
    const history = makeRatiosHistory();
    getHistoryMock.mockResolvedValue({
      ...history,
      points: history.points.map((point) => ({ ...point, grossMargin: 0.25 })),
    });
    getFinancialsMock.mockResolvedValue(
      makeFinancials(
        [makeRow(2025, 'FY', { income: { revenue: 1000, costOfRevenue: 750, netIncome: 30 } })],
        'annual',
      ),
    );
    await renderPage();

    const table = screen.getByRole('table', { name: 'Estado de resultados anual de AMD' });
    expect(within(table).queryByRole('rowheader', { name: 'Utilidad bruta' })).toBeNull();
    expect(within(table).getByRole('rowheader', { name: 'Costo de ventas' })).toBeTruthy();
    const margins = within(screen.getByRole('table', { name: 'Márgenes' }));
    const gross = margins
      .getAllByRole('row')
      .slice(1)
      .map((row) => row.children[1]?.textContent);
    expect(gross).toContain('25.0%');
    expect(gross).not.toContain('Sin dato');
  });

  it('si falla el histórico, salen las barras y la tabla, y no el gráfico de márgenes', async () => {
    getHistoryMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    expect(chartTitles()).toEqual(['Ingresos y utilidad neta']);
    expect(screen.getByRole('table', { name: 'Estado de resultados anual de AMD' })).toBeTruthy();
  });
});
