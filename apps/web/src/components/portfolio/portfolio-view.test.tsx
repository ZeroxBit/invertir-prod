// @vitest-environment jsdom
import type { PortfolioResponse } from '@invertir/shared';
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { PORTFOLIO_CURRENCY_STORAGE_KEY } from '@/lib/portfolio/currency';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeQuote } from '@/lib/realtime/test-utils';
import { PortfolioView } from './portfolio-view';
import {
  makeEmptyPortfolio,
  makeHistory,
  makeMissingPricePosition,
  makePortfolio,
  makeTransaction,
} from './test-fixtures';

vi.mock(
  'lightweight-charts',
  async () => (await import('@/components/chart/lightweight-charts-mock')).mock,
);
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));

const api = vi.hoisted(() => ({
  getPortfolio: vi.fn(),
  getPortfolioHistory: vi.fn(),
  getPortfolioTransactions: vi.fn(),
  createTransaction: vi.fn(),
  updateTransaction: vi.fn(),
  deleteTransaction: vi.fn(),
  searchInstruments: vi.fn(),
}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  ...api,
}));

const NBSP = ' ';
let socket: FakeSocket;

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, '', '/portafolio');
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
  for (const mock of Object.values(api)) mock.mockReset();
  api.getPortfolio.mockImplementation(async () => makePortfolio());
  api.getPortfolioHistory.mockImplementation(async () => makeHistory());
  api.getPortfolioTransactions.mockImplementation(async () => ({
    items: [makeTransaction({ id: 1 })],
    nextCursor: null,
  }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
  vi.useRealTimers();
});

/** Monta la vista y deja que lleguen las primeras respuestas. */
async function mount(initialCurrency: 'USD' | 'MXN' | null = null) {
  const view = render(<PortfolioView initialCurrency={initialCurrency} />);
  await settle();
  return view;
}

const settle = () =>
  act(async () => {
    await flushMicrotasks();
    await flushMicrotasks();
  });

const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLInputElement;

describe('PortfolioView: carga', () => {
  it('mientras llega muestra un esqueleto, con el título y el botón de añadir ya visibles', () => {
    api.getPortfolio.mockImplementation(() => new Promise(() => {}));
    render(<PortfolioView initialCurrency="USD" />);
    expect(screen.getByTestId('portfolio-loading')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Portafolio' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Añadir operación' })).toBeTruthy();
  });

  it('con datos muestra resumen, gráfico, posiciones, distribución, operaciones y pie', async () => {
    await mount('USD');

    expect(screen.queryByTestId('portfolio-loading')).toBeNull();
    expect(screen.getByTestId('total-value').textContent).toContain(`USD${NBSP}2,640.00`);
    expect(screen.getByTestId('day-gain').textContent).toContain('+0.76%');
    expect(screen.getByTestId('total-gain').textContent).toContain('+14.78%');
    expect(screen.getByTestId('value-chart')).toBeTruthy();
    expect(screen.getByTestId('legend-value').textContent).toBe(`USD${NBSP}2,640.00`);
    expect(screen.getByRole('table', { name: 'Posiciones abiertas' })).toBeTruthy();
    expect(screen.getByTestId('allocation')).toBeTruthy();
    expect(screen.getAllByTestId('transaction-item')).toHaveLength(1);
    expect(screen.getByTestId('portfolio-footer')).toBeTruthy();
    expect(screen.getByText('2 de 30 posiciones abiertas.')).toBeTruthy();
    expect(screen.queryByTestId('mock-notice')).toBeNull();
    expect(screen.queryByTestId('warnings-notice')).toBeNull();
  });

  it('pide el portafolio y el historial con la divisa y el rango por defecto (1 año)', async () => {
    await mount('USD');
    expect(api.getPortfolio).toHaveBeenCalledWith(
      'USD',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(api.getPortfolioHistory).toHaveBeenCalledWith(
      'USD',
      '1Y',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('el historial no impide ver lo demás si falla, y se puede reintentar', async () => {
    api.getPortfolioHistory.mockRejectedValueOnce(new ApiError(500, null));
    await mount('USD');

    expect(screen.getByTestId('total-value')).toBeTruthy();
    expect(screen.getByText('No se pudo cargar el historial.')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    });
    await settle();
    expect(screen.queryByText('No se pudo cargar el historial.')).toBeNull();
    expect(screen.getByTestId('legend-value').textContent).toBe(`USD${NBSP}2,640.00`);
  });

  it('cambiar el rango pide el historial de ese rango', async () => {
    await mount('USD');
    api.getPortfolioHistory.mockImplementation(async () => makeHistory({ range: '5Y' }));
    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: '5 años' }));
    });
    await settle();
    expect(api.getPortfolioHistory).toHaveBeenLastCalledWith('USD', '5Y', expect.anything());
    expect(radio('5 años').checked).toBe(true);
  });
});

describe('PortfolioView: API caída', () => {
  it('dice que no se pudo cargar y reintenta', async () => {
    api.getPortfolio.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    await mount('USD');

    expect(screen.getByTestId('portfolio-error').textContent).toContain(
      'No se pudo cargar el portafolio',
    );
    expect(screen.queryByTestId('total-value')).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    });
    await settle();
    expect(screen.queryByTestId('portfolio-error')).toBeNull();
    expect(screen.getByTestId('total-value')).toBeTruthy();
  });

  it('si falla una actualización con datos ya cargados, los conserva y lo avisa', async () => {
    await mount('USD');
    api.getPortfolio.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));

    // Una operación borrada provoca una recarga.
    api.deleteTransaction.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: /^Borrar compra/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Borrar operación' }));
    });
    await settle();

    expect(screen.getByTestId('total-value').textContent).toContain('2,640.00');
    expect(screen.getByText(/No se pudieron actualizar los datos/)).toBeTruthy();
    expect(screen.queryByTestId('portfolio-error')).toBeNull();
  });
});

describe('PortfolioView: portafolio vacío', () => {
  it('explica qué es y ofrece la primera operación, que abre el formulario', async () => {
    api.getPortfolio.mockImplementation(async () => makeEmptyPortfolio());
    api.getPortfolioTransactions.mockImplementation(async () => ({ items: [], nextCursor: null }));
    await mount('USD');

    const empty = screen.getByTestId('portfolio-empty');
    expect(empty.textContent).toContain('Aún no tienes operaciones');
    expect(screen.queryByTestId('total-value')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(within(empty).getByRole('button', { name: 'Añadir la primera operación' }));
    expect(screen.getByRole('dialog', { name: 'Añadir operación' })).toBeTruthy();
    expect(screen.queryByTestId('picked-instrument')).toBeNull();
  });

  it('con solo posiciones cerradas no es un portafolio vacío', async () => {
    api.getPortfolio.mockImplementation(async () =>
      makeEmptyPortfolio({
        closedPositions: [
          {
            instrument: makePortfolio().positions[0]!.instrument,
            realizedGain: { local: 10, base: 10 },
            dividends: { local: 0, base: 0 },
            totalGain: { local: 10, base: 10 },
            closedAt: '2026-11-20',
          },
        ],
      }),
    );
    await mount('USD');
    expect(screen.queryByTestId('portfolio-empty')).toBeNull();
    expect(screen.getByTestId('no-positions')).toBeTruthy();
    expect(screen.getByTestId('closed-positions')).toBeTruthy();
  });
});

describe('PortfolioView: datos que faltan y precios simulados', () => {
  it('muestra "Sin dato" con su motivo y los avisos, nunca ceros', async () => {
    const missing = makeMissingPricePosition();
    const base = makePortfolio();
    const portfolio: PortfolioResponse = {
      ...base,
      positions: [base.positions[0]!, missing],
      totals: {
        ...base.totals,
        value: null,
        totalGain: null,
        totalGainPercent: null,
        dayGain: null,
        dayGainPercent: null,
      },
      warnings: [{ code: 'missing_price', symbol: 'SAP' }],
    };
    api.getPortfolio.mockImplementation(async () => portfolio);
    await mount('USD');

    expect(screen.getByTestId('total-value').textContent).toContain('Sin dato');
    expect(screen.getByTestId('total-gain').textContent).toContain('Sin dato');
    expect(screen.getByTestId('warnings-notice').textContent).toContain(
      'Sin cotización: SAP. No se puede calcular su valor ni sus ganancias.',
    );
    const row = within(screen.getByRole('table', { name: 'Posiciones abiertas' }))
      .getAllByRole('row')
      .find((item) => item.getAttribute('data-symbol') === 'SAP')!;
    expect(row.textContent).toContain('Sin dato');
  });

  it('con precios simulados lo dice de forma visible', async () => {
    api.getPortfolio.mockImplementation(async () => makePortfolio({ marketDataKind: 'mock' }));
    await mount('USD');
    expect(screen.getByTestId('mock-notice').textContent).toContain('Precios simulados');
    expect(screen.getByTestId('mock-notice').textContent).toContain('no son reales');
  });
});

describe('PortfolioView: selector de divisa', () => {
  it('sin URL ni nada guardado usa USD', async () => {
    await mount(null);
    expect(radio('USD').checked).toBe(true);
    expect(api.getPortfolio).toHaveBeenCalledTimes(1);
    expect(api.getPortfolio).toHaveBeenCalledWith('USD', expect.anything());
  });

  it('la divisa de la URL manda', async () => {
    window.localStorage.setItem(PORTFOLIO_CURRENCY_STORAGE_KEY, 'USD');
    await mount('MXN');
    expect(radio('MXN').checked).toBe(true);
    expect(api.getPortfolio).toHaveBeenCalledWith('MXN', expect.anything());
    expect(api.getPortfolio).not.toHaveBeenCalledWith('USD', expect.anything());
  });

  it('sin URL usa la recordada en el navegador y la pone en la URL', async () => {
    window.localStorage.setItem(PORTFOLIO_CURRENCY_STORAGE_KEY, 'MXN');
    await mount(null);
    expect(radio('MXN').checked).toBe(true);
    expect(api.getPortfolio).toHaveBeenCalledWith('MXN', expect.anything());
    // Sin pedir antes los datos en USD (sin parpadeo de la divisa equivocada).
    expect(api.getPortfolio).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe('?moneda=MXN');
  });

  it('una divisa recordada que no vale se ignora', async () => {
    window.localStorage.setItem(PORTFOLIO_CURRENCY_STORAGE_KEY, 'EUR');
    await mount(null);
    expect(radio('USD').checked).toBe(true);
    expect(api.getPortfolio).toHaveBeenCalledWith('USD', expect.anything());
  });

  it('al elegir otra divisa recarga todo con ella, la recuerda y la pone en la URL', async () => {
    await mount('USD');
    api.getPortfolio.mockImplementation(async () =>
      makePortfolio({ currency: 'MXN', totals: { ...makePortfolio().totals, value: 52800 } }),
    );
    api.getPortfolioHistory.mockImplementation(async () => makeHistory({ currency: 'MXN' }));

    await act(async () => {
      fireEvent.click(radio('MXN'));
    });
    await settle();

    expect(api.getPortfolio).toHaveBeenLastCalledWith('MXN', expect.anything());
    expect(api.getPortfolioHistory).toHaveBeenLastCalledWith('MXN', '1Y', expect.anything());
    expect(window.localStorage.getItem(PORTFOLIO_CURRENCY_STORAGE_KEY)).toBe('MXN');
    expect(window.location.search).toBe('?moneda=MXN');
    expect(screen.getByTestId('total-value').textContent).toContain(`MXN${NBSP}52,800.00`);
    expect(radio('MXN').checked).toBe(true);
  });

  it('al cambiar de divisa no deja ver los números de la otra mientras llegan los nuevos', async () => {
    await mount('USD');
    api.getPortfolio.mockImplementation(() => new Promise(() => {}));
    await act(async () => {
      fireEvent.click(radio('MXN'));
    });
    expect(screen.getByTestId('portfolio-loading')).toBeTruthy();
    expect(screen.queryByTestId('total-value')).toBeNull();
  });

  it('el HTML del servidor no parpadea: sin URL es un esqueleto sin divisa marcada; con URL, la de la URL', () => {
    const withoutUrl = renderToString(<PortfolioView initialCurrency={null} />);
    expect(withoutUrl).toContain('data-testid="portfolio-loading"');
    expect(withoutUrl).not.toMatch(/checked=""/);

    const withUrl = renderToString(<PortfolioView initialCurrency="MXN" />);
    expect(withUrl).toContain('data-testid="portfolio-loading"');
    expect(withUrl).toMatch(/value="MXN" checked=""|checked="" [^>]*value="MXN"/);
    expect(withUrl).not.toMatch(/value="USD" checked=""|checked="" [^>]*value="USD"/);
  });
});

describe('PortfolioView: operaciones', () => {
  it('"Añadir operación" abre el formulario sin instrumento', async () => {
    await mount('USD');
    fireEvent.click(screen.getByRole('button', { name: 'Añadir operación' }));
    const dialog = screen.getByRole('dialog', { name: 'Añadir operación' });
    expect(screen.queryByTestId('picked-instrument')).toBeNull();
    expect(within(dialog).getByRole('combobox')).toBeTruthy();
  });

  it('guardar una operación nueva recarga portafolio, historial y operaciones', async () => {
    await mount('USD');
    const portfolioCalls = api.getPortfolio.mock.calls.length;
    const historyCalls = api.getPortfolioHistory.mock.calls.length;
    const transactionCalls = api.getPortfolioTransactions.mock.calls.length;

    // Se edita una existente (el alta con el buscador ya está probada en el formulario).
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Editar compra de 10 AAPL/ }));
    });
    const dialog = screen.getByRole('dialog', { name: 'Editar operación' });
    expect((within(dialog).getByLabelText(/^Cantidad/) as HTMLInputElement).value).toBe('10');
    fireEvent.change(within(dialog).getByLabelText(/^Cantidad/), { target: { value: '12' } });
    api.updateTransaction.mockResolvedValue(makeTransaction({ id: 1, quantity: '12' }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));
    });
    await settle();

    expect(api.updateTransaction).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ symbol: 'AAPL', type: 'buy', quantity: '12', price: '150' }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.getPortfolio.mock.calls.length).toBe(portfolioCalls + 1);
    expect(api.getPortfolioHistory.mock.calls.length).toBe(historyCalls + 1);
    expect(api.getPortfolioTransactions.mock.calls.length).toBe(transactionCalls + 1);
  });

  it('un 409 al editar deja el formulario abierto con el mensaje y sin recargar nada', async () => {
    await mount('USD');
    const portfolioCalls = api.getPortfolio.mock.calls.length;

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Editar compra/ }));
    });
    api.updateTransaction.mockRejectedValue(
      new ApiError(409, {
        statusCode: 409,
        code: 'insufficient_quantity',
        message: 'Después de este cambio no tendrías acciones para una venta.',
        details: { symbol: 'AAPL', date: '2026-11-03', available: '5', requested: '10' },
      } as never),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    });

    expect(screen.getByTestId('api-error').textContent).toContain('no tendrías acciones');
    expect(screen.getByRole('dialog', { name: 'Editar operación' })).toBeTruthy();
    expect(api.getPortfolio.mock.calls.length).toBe(portfolioCalls);
  });

  it('borrar una operación recarga portafolio, historial y operaciones', async () => {
    await mount('USD');
    const before = {
      portfolio: api.getPortfolio.mock.calls.length,
      history: api.getPortfolioHistory.mock.calls.length,
      transactions: api.getPortfolioTransactions.mock.calls.length,
    };
    api.deleteTransaction.mockResolvedValue(undefined);

    fireEvent.click(screen.getByRole('button', { name: /^Borrar compra de 10 AAPL/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Borrar operación' }));
    });
    await settle();

    expect(api.deleteTransaction).toHaveBeenCalledWith(1);
    expect(api.getPortfolio.mock.calls.length).toBe(before.portfolio + 1);
    expect(api.getPortfolioHistory.mock.calls.length).toBe(before.history + 1);
    expect(api.getPortfolioTransactions.mock.calls.length).toBe(before.transactions + 1);
  });

  it('los filtros de operaciones ofrecen los instrumentos del portafolio', async () => {
    await mount('USD');
    const select = screen.getByLabelText('Instrumento') as HTMLSelectElement;
    expect([...select.options].map((option) => option.value)).toEqual(['', 'AAPL', 'CSPX.L']);
  });
});

describe('PortfolioView: precios en vivo', () => {
  it('una cotización de una posición vuelve a pedir /portfolio (agrupado), sin recalcular nada en el cliente', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    render(<PortfolioView initialCurrency="USD" />);
    await settle();
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });
    expect(api.getPortfolio).toHaveBeenCalledTimes(1);
    const totalBefore = screen.getByTestId('total-value').textContent;

    await act(async () => {
      socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { price: 200 }));
      socket.receive(WS_EVENTS.quote, makeQuote('CSPX.L', { price: 63000 }));
      await flushMicrotasks();
    });
    // Las cifras no cambian por su cuenta: solo cuando responde la API.
    expect(screen.getByTestId('total-value').textContent).toBe(totalBefore);
    expect(api.getPortfolio).toHaveBeenCalledTimes(1);

    api.getPortfolio.mockImplementation(async () =>
      makePortfolio({ totals: { ...makePortfolio().totals, value: 2700 } }),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(api.getPortfolio).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('total-value').textContent).toContain(`USD${NBSP}2,700.00`);
  });

  it('se suscribe a los símbolos de las posiciones abiertas', async () => {
    await mount('USD');
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });
    const subscribed = socket
      .sentOf(WS_EVENTS.subscribe)
      .flatMap((payload) => (payload as { symbols: string[] }).symbols);
    expect(subscribed.sort()).toEqual(['AAPL', 'CSPX.L']);
  });
});
