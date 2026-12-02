// @vitest-environment jsdom
import type { TechnicalAnalysis } from '@invertir/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeForex, makeInstrument } from '@/components/instrument/test-fixtures';
import {
  makeAnalysis,
  makeSummary,
  makeTally,
  makeUnavailableAnalysis,
} from '@/components/technical/test-fixtures';
import { ApiError, getInstrument, getTechnical, getTechnicalSummary } from '@/lib/api';
import TecnicoPage, { generateMetadata } from './page';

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
  getTechnical: vi.fn(),
  getTechnicalSummary: vi.fn(),
}));

const getInstrumentMock = vi.mocked(getInstrument);
const getTechnicalMock = vi.mocked(getTechnical);
const getSummaryMock = vi.mocked(getTechnicalSummary);

const CSPX = () =>
  makeInstrument({
    symbol: 'CSPX.L',
    name: 'iShares Core S&P 500 UCITS ETF',
    exchange: 'LSE',
    type: 'etf',
    currency: 'USD',
    intraday: false,
  });

type SearchParams = Record<string, string | string[] | undefined>;

async function renderPage(slug = 'AAPL', searchParams: SearchParams = {}) {
  const element = await TecnicoPage({
    params: Promise.resolve({ slug }),
    searchParams: Promise.resolve(searchParams),
  });
  return render(element as ReactElement);
}

const selector = () =>
  within(screen.getByRole('navigation', { name: 'Temporalidad del análisis' }));
const current = () =>
  selector()
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent);

beforeEach(() => {
  getInstrumentMock.mockReset().mockResolvedValue(makeInstrument());
  getTechnicalMock
    .mockReset()
    .mockImplementation(async (_symbol, interval = '1d') => makeAnalysis({ interval }));
  getSummaryMock.mockReset().mockResolvedValue(makeSummary());
});

afterEach(cleanup);

describe('generateMetadata', () => {
  it('el título nombra el símbolo', async () => {
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'AAPL' }) })).title).toBe(
      'Análisis técnico de AAPL',
    );
    expect((await generateMetadata({ params: Promise.resolve({ slug: 'EUR_USD' }) })).title).toBe(
      'Análisis técnico de EUR/USD',
    );
  });

  it('con un slug inválido el título es genérico', async () => {
    expect((await generateMetadata({ params: Promise.resolve({ slug: '../x' }) })).title).toBe(
      'Análisis técnico',
    );
  });
});

describe('TecnicoPage: datos', () => {
  it('pide el resumen y el análisis diario sin caché, los dos a la vez', async () => {
    let resolveAnalysis: (analysis: TechnicalAnalysis) => void = () => {};
    getTechnicalMock.mockReturnValue(new Promise((resolve) => (resolveAnalysis = resolve)));

    const pending = TecnicoPage({
      params: Promise.resolve({ slug: 'AAPL' }),
      searchParams: Promise.resolve({}),
    });
    // El análisis sigue pendiente y el resumen ya se pidió: no esperan uno a otro.
    await vi.waitFor(() => expect(getTechnicalMock).toHaveBeenCalled());
    expect(getSummaryMock).toHaveBeenCalled();

    resolveAnalysis(makeAnalysis());
    render((await pending) as ReactElement);

    expect(getTechnicalMock).toHaveBeenCalledWith('AAPL', '1d', { cache: 'no-store' });
    expect(getSummaryMock).toHaveBeenCalledWith('AAPL', { cache: 'no-store' });
  });

  it('pinta cabecera, selector, tres velocímetros, tres tablas y la explicación', async () => {
    await renderPage();

    expect(
      screen.getByRole('heading', { level: 2, name: 'Análisis técnico · Diario' }),
    ).toBeTruthy();
    expect(selector().getAllByRole('link')).toHaveLength(8);
    expect(
      screen.getAllByRole('img').map((svg) => svg.getAttribute('aria-label')?.split(':')[0]),
    ).toEqual(['Resumen', 'Medias móviles', 'Osciladores']);
    for (const name of [
      'Medias móviles de AAPL (Diario)',
      'Osciladores de AAPL (Diario)',
      'Puntos pivote de AAPL (Diario)',
    ]) {
      expect(screen.getByRole('table', { name })).toBeTruthy();
    }
    expect(screen.getByText('¿Cómo se calcula?')).toBeTruthy();
    expect(
      screen.getByText(
        'Indicadores automáticos con fines informativos; no son una recomendación de inversión.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('el velocímetro grande es el del resumen y los pequeños el de medias y osciladores', async () => {
    const { container } = await renderPage();

    expect(
      [...container.querySelectorAll('[data-gauge]')].map((g) => g.getAttribute('data-gauge')),
    ).toEqual(['lg', 'sm', 'sm']);
  });

  it('las insignias del selector salen del resumen de todas las temporalidades', async () => {
    getSummaryMock.mockResolvedValue(
      makeSummary([], { '1h': makeTally({ signal: 'strong_sell', score: -0.8 }) }),
    );
    await renderPage();

    expect(
      within(selector().getByRole('link', { name: /^1 h/ })).getByText('Venta fuerte'),
    ).toBeTruthy();
  });

  it('los precios usan los decimales del activo (divisa con 5 decimales)', async () => {
    getInstrumentMock.mockResolvedValue(makeForex());
    getTechnicalMock.mockResolvedValue(
      makeAnalysis({
        symbol: 'EUR/USD',
        price: 1.08058,
        movingAverages: [
          {
            period: 5,
            simple: { value: 1.0803, signal: 'buy' },
            exponential: { value: null, signal: null },
          },
        ],
      }),
    );
    await renderPage('EUR_USD');

    expect(getTechnicalMock).toHaveBeenCalledWith('EUR/USD', '1d', { cache: 'no-store' });
    expect(screen.getByText('Precio usado:').nextElementSibling?.textContent).toBe('1.08058');
    expect(screen.getByText('Tipos de cambio.')).toBeTruthy();
    expect(screen.getByRole('table', { name: /^Medias móviles/ }).textContent).toContain('1.08030');
  });
});

describe('TecnicoPage: temporalidad (searchParams.interval)', () => {
  it.each([
    ['5m', '5 min'],
    ['15m', '15 min'],
    ['30m', '30 min'],
    ['1h', '1 h'],
    ['4h', '4 h'],
    ['1d', 'Diario'],
    ['1w', 'Semanal'],
    ['1M', 'Mensual'],
  ] as const)(
    'interval=%s pide esa temporalidad y la marca como activa',
    async (interval, label) => {
      await renderPage('AAPL', { interval });

      expect(getTechnicalMock).toHaveBeenCalledWith('AAPL', interval, { cache: 'no-store' });
      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
        `Análisis técnico · ${label}`,
      );
      expect(current()).toHaveLength(1);
      expect(current()[0]).toContain(label);
      expect(screen.queryByRole('status')).toBeNull();
    },
  );

  it('sin interval usa la diaria y no avisa', async () => {
    await renderPage();

    expect(getTechnicalMock).toHaveBeenCalledWith('AAPL', '1d', { cache: 'no-store' });
    expect(current()[0]).toContain('Diario');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it.each(['2h', '1m', '1D', ''])(
    'interval=%j no es válido: usa la diaria y avisa',
    async (interval) => {
      await renderPage('AAPL', { interval });

      expect(getTechnicalMock).toHaveBeenCalledWith('AAPL', '1d', { cache: 'no-store' });
      expect(screen.getByRole('status').textContent).toBe(
        `La temporalidad «${interval}» no es válida. Se muestra el análisis diario.`,
      );
      expect(current()[0]).toContain('Diario');
    },
  );

  it('un parámetro repetido tampoco es válido', async () => {
    await renderPage('AAPL', { interval: ['1h', '4h'] });

    expect(getTechnicalMock).toHaveBeenCalledWith('AAPL', '1d', { cache: 'no-store' });
    expect(screen.getByRole('status').textContent).toContain('no es válida');
  });

  describe('instrumento sin datos intradía (CSPX.L)', () => {
    beforeEach(() => {
      getInstrumentMock.mockResolvedValue(CSPX());
      getSummaryMock.mockResolvedValue(makeSummary(['5m', '15m', '30m', '1h', '4h']));
    });

    it.each(['5m', '1h', '4h'])(
      'interval=%s se cambia por la diaria y se avisa',
      async (interval) => {
        await renderPage('CSPX.L', { interval });

        expect(getTechnicalMock).toHaveBeenCalledTimes(1);
        expect(getTechnicalMock).toHaveBeenCalledWith('CSPX.L', '1d', { cache: 'no-store' });
        expect(screen.getByRole('status').textContent).toContain(
          'Este instrumento solo tiene velas diarias',
        );
        expect(current()[0]).toContain('Diario');
      },
    );

    it('deshabilita 5 min a 4 h con su explicación y deja 1d, 1w y 1M', async () => {
      await renderPage('CSPX.L');

      const disabled = selector()
        .getAllByRole('link')
        .filter((link) => link.getAttribute('aria-disabled') === 'true');
      expect(disabled).toHaveLength(5);
      expect(disabled.every((link) => link.textContent?.includes('solo tiene velas diarias'))).toBe(
        true,
      );
      expect(
        selector()
          .getAllByRole('link')
          .filter((link) => link.hasAttribute('href'))
          .map((link) => link.getAttribute('href')),
      ).toEqual([
        '/instrumento/CSPX.L/tecnico',
        '/instrumento/CSPX.L/tecnico?interval=1w',
        '/instrumento/CSPX.L/tecnico?interval=1M',
      ]);
    });

    it.each(['1d', '1w', '1M'] as const)(
      'interval=%s se respeta y no se avisa',
      async (interval) => {
        await renderPage('CSPX.L', { interval });

        expect(getTechnicalMock).toHaveBeenCalledWith('CSPX.L', interval, { cache: 'no-store' });
        expect(screen.queryByRole('status')).toBeNull();
      },
    );
  });
});

describe('TecnicoPage: estados', () => {
  it('sin velas (available=false) lo explica y no pinta velocímetros ni tablas', async () => {
    getTechnicalMock.mockResolvedValue(makeUnavailableAnalysis('1h'));
    await renderPage('AAPL', { interval: '1h' });

    expect(screen.getByText('No hay datos suficientes para el análisis técnico')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
    // El selector sigue ahí para cambiar de temporalidad y la explicación también.
    expect(selector().getAllByRole('link')).toHaveLength(8);
    expect(screen.getByText('¿Cómo se calcula?')).toBeTruthy();
    expect(screen.queryByText('Última vela:')).toBeNull();
  });

  it('un instrumento sin seguimiento no pide nada a la API y muestra el estado vacío', async () => {
    getInstrumentMock.mockResolvedValue(
      makeInstrument({ tracked: false, quote: null, stats: null }),
    );
    await renderPage();

    expect(getTechnicalMock).not.toHaveBeenCalled();
    expect(getSummaryMock).not.toHaveBeenCalled();
    expect(screen.getByText('No hay datos suficientes para el análisis técnico')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  describe.each([
    ['la API no responde', () => new ApiError(0, null, { kind: 'network', message: 'sin red' })],
    ['la API responde 500', () => new ApiError(500, { statusCode: 500, message: 'Error interno' })],
    [
      'la API responde 400',
      () => new ApiError(400, { statusCode: 400, message: 'interval inválido' }),
    ],
  ])('cuando %s', (_name, makeError) => {
    it('muestra una tarjeta de error con reintento, sin romper la ficha', async () => {
      getTechnicalMock.mockRejectedValue(makeError());
      await renderPage();

      const alert = screen.getByRole('alert');
      expect(within(alert).getByText('No se pudo cargar el análisis técnico')).toBeTruthy();
      expect(within(alert).getByRole('button', { name: 'Reintentar' })).toBeTruthy();
      expect(
        screen.getByRole('heading', { level: 2, name: 'Análisis técnico · Diario' }),
      ).toBeTruthy();
      expect(screen.queryByRole('table')).toBeNull();
      expect(screen.queryByRole('img')).toBeNull();
    });
  });

  it('si solo falla el resumen, la página funciona sin las insignias del selector', async () => {
    getSummaryMock.mockRejectedValue(new ApiError(500));
    await renderPage();

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByRole('table')).toHaveLength(3);
    expect(selector().getAllByRole('link')).toHaveLength(8);
    expect(selector().queryByText('Compra')).toBeNull();
  });

  it('un error que no es de la API (fallo de programación) llega al límite de errores', async () => {
    getTechnicalMock.mockRejectedValue(new RangeError('bug'));

    await expect(renderPage()).rejects.toThrow('bug');
  });

  it('un slug inválido o un instrumento que no existe dan 404', async () => {
    await expect(renderPage('no es un símbolo')).rejects.toThrow(NotFoundError);

    getInstrumentMock.mockRejectedValue(new ApiError(404));
    await expect(renderPage('ZZZZ')).rejects.toThrow(NotFoundError);
    expect(getTechnicalMock).not.toHaveBeenCalled();
  });
});

describe('TecnicoPage: móvil', () => {
  it('los tres velocímetros se apilan en una columna y pasan a rejilla desde la tableta', async () => {
    const { container } = await renderPage();

    const gauges = container.querySelector('section[aria-label="Resumen de señales"]');
    // Sin prefijo: una columna (apilados). Con `md:`/`lg:`: rejilla de 2 y de 3.
    expect(gauges?.className).toContain('grid');
    expect(gauges?.className).not.toMatch(/(^|\s)grid-cols-/);
    expect(gauges?.className).toContain('md:grid-cols-2');
    expect(gauges?.className).toContain('lg:grid-cols-');
  });

  it('las tablas de medias y osciladores van lado a lado solo en pantallas muy anchas (xl)', async () => {
    await renderPage();

    const grid = screen.getByRole('table', { name: /^Medias móviles/ }).closest('div.grid');
    expect(grid?.className).toContain('xl:grid-cols-2');
    expect(grid?.className).not.toMatch(/(^|\s)grid-cols-/);
    expect(within(grid as HTMLElement).getByRole('table', { name: /^Osciladores/ })).toBeTruthy();
    // Los puntos pivote (8 columnas) quedan fuera, a todo el ancho.
    expect(within(grid as HTMLElement).queryByRole('table', { name: /^Puntos pivote/ })).toBeNull();
  });

  it('cada tabla tiene su propio scroll horizontal (y es relative)', async () => {
    await renderPage();

    for (const table of screen.getAllByRole('table')) {
      expect(table.parentElement?.className).toContain('overflow-x-auto');
      expect(table.parentElement?.className).toContain('relative');
    }
  });
});
