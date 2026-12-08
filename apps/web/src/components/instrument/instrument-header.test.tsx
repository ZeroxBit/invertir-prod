// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeAlert, makeAlertsResponse } from '@/lib/alerts/test-utils';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import { InstrumentHeader } from './instrument-header';
import { makeForex, makeInstrument } from './test-fixtures';

// El distintivo de precios simulados es un componente de servidor asíncrono (lee /health): no se
// pinta en jsdom. Su comportamiento se prueba aparte (market-data-badge.test.tsx).
vi.mock('@/components/market-data-badge', () => ({
  MarketDataBadge: ({ align }: { align?: string }) => (
    <span data-testid="market-data-badge" data-align={align} />
  ),
}));

// "Crear alerta" pide a la API las alertas del instrumento: aquí es una API simulada.
const getAlerts = vi.hoisted(() => vi.fn());
vi.mock('@/lib/alerts/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/alerts/api')>()),
  getAlerts,
}));

beforeEach(() => {
  getAlerts.mockReset();
  getAlerts.mockResolvedValue(makeAlertsResponse());
  setRealtimeClient(new RealtimeClient({ createSocket: () => new FakeSocket() }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

describe('InstrumentHeader', () => {
  it('muestra el símbolo grande, el nombre, la bolsa con su MIC, el tipo y la divisa', () => {
    render(<InstrumentHeader instrument={makeInstrument()} />);

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('AAPL');
    expect(screen.getByText('Apple Inc.')).toBeTruthy();
    expect(screen.getByText('NASDAQ (XNGS)')).toBeTruthy();
    expect(screen.getByText('Acción')).toBeTruthy();
    expect(screen.getByText('Divisa: USD')).toBeTruthy();
  });

  it('sin MIC (divisas) muestra solo la bolsa', () => {
    render(<InstrumentHeader instrument={makeForex()} />);

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('EUR/USD');
    expect(screen.getByText('FOREX')).toBeTruthy();
    expect(screen.getByText('Divisa')).toBeTruthy();
  });

  it('un instrumento normal no lleva insignias', () => {
    const { container } = render(<InstrumentHeader instrument={makeInstrument()} />);

    expect(container.querySelector('h1')?.parentElement?.querySelectorAll('span')).toHaveLength(0);
    expect(screen.queryByText('Cierre diario')).toBeNull();
    expect(screen.queryByText('Sin seguimiento')).toBeNull();
    expect(screen.queryByText(/vía ETF/)).toBeNull();
  });

  it('"Cierre diario" para los que no tienen intradía', () => {
    render(<InstrumentHeader instrument={makeInstrument({ symbol: 'CSPX.L', intraday: false })} />);

    expect(screen.getByText('Cierre diario')).toBeTruthy();
  });

  it('"Sin seguimiento" para los que el worker no sigue', () => {
    render(<InstrumentHeader instrument={makeInstrument({ tracked: false, quote: null })} />);

    expect(screen.getByText('Sin seguimiento')).toBeTruthy();
    expect(screen.getByText('Sin cotización disponible')).toBeTruthy();
  });

  it.each([
    ['SPY', 'S&P 500'],
    ['QQQ', 'Nasdaq 100'],
    ['DIA', 'Dow Jones'],
    ['IWM', 'Russell 2000'],
  ])('%s lleva la insignia "%s vía ETF"', (symbol, index) => {
    render(<InstrumentHeader instrument={makeInstrument({ symbol, type: 'etf' })} />);

    expect(screen.getByText(`${index} vía ETF`)).toBeTruthy();
  });

  it('incluye el bloque de precio en vivo', () => {
    render(<InstrumentHeader instrument={makeInstrument()} />);

    expect(screen.getByTestId('live-price')).toBeTruthy();
  });
});

describe('InstrumentHeader: precios simulados', () => {
  it('junto al precio grande va el distintivo de precios simulados (si el servidor lo pinta)', () => {
    render(<InstrumentHeader instrument={makeInstrument()} />);

    const badge = screen.getByTestId('market-data-badge');
    expect(badge.getAttribute('data-align')).toBe('end');
    expect(badge.parentElement).toBe(screen.getByTestId('live-price').parentElement);
  });

  it('con un instrumento sin seguimiento, el precio guardado lo dice', () => {
    render(<InstrumentHeader instrument={makeInstrument({ tracked: false })} />);

    expect(screen.getByTestId('saved-quote').textContent).toBe('Última cotización guardada');
  });
});

describe('InstrumentHeader: botones de alertas y portafolio', () => {
  it('los botones van juntos en una fila propia tras el nombre y los datos, no entre el símbolo y el nombre', async () => {
    render(<InstrumentHeader instrument={makeInstrument({ intraday: false })} />);

    const createAlert = screen.getByRole('button', { name: 'Crear alerta' });
    const addTransaction = screen.getByRole('button', { name: 'Añadir al portafolio' });
    const actions = screen.getByTestId('instrument-actions');
    expect(actions.contains(createAlert) && actions.contains(addTransaction)).toBe(true);
    expect(actions.className).toContain('flex-wrap');

    const follows = (before: Element, after: Element) =>
      Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);
    const heading = screen.getByRole('heading', { level: 1 });
    const badge = screen.getByText('Cierre diario');
    const name = screen.getByText('Apple Inc.');
    const data = screen.getByText(/^Divisa: /);
    // Orden en el móvil: símbolo (con la estrella) y etiqueta; nombre; datos; y después los botones.
    expect(follows(heading, badge)).toBe(true);
    expect(follows(badge, name)).toBe(true);
    expect(follows(name, data)).toBe(true);
    expect(follows(data, actions)).toBe(true);
    await waitFor(() => expect(getAlerts).toHaveBeenCalledWith('AAPL', expect.anything()));
  });

  it('una divisa admite alertas pero no operaciones del portafolio', () => {
    render(<InstrumentHeader instrument={makeForex()} />);

    expect(screen.getByRole('button', { name: 'Crear alerta' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Añadir al portafolio' })).toBeNull();
  });

  it('un índice no admite ninguna de las dos y no pide alertas a la API', () => {
    render(<InstrumentHeader instrument={makeInstrument({ symbol: 'SPX', type: 'index' })} />);

    expect(screen.queryByRole('button', { name: 'Crear alerta' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Añadir al portafolio' })).toBeNull();
    expect(getAlerts).not.toHaveBeenCalled();
  });

  it('si el instrumento ya tiene alertas activas lo dice con el número y enlaza a /alertas', async () => {
    getAlerts.mockResolvedValue(
      makeAlertsResponse([
        makeAlert(1),
        makeAlert(2, { armed: false }),
        makeAlert(3, { status: 'paused' }),
        makeAlert(4, { status: 'triggered' }),
      ]),
    );

    render(<InstrumentHeader instrument={makeInstrument()} />);

    const link = await screen.findByRole('link', { name: '2 alertas activas' });
    expect(link.getAttribute('href')).toBe('/alertas');
  });

  it('con una sola alerta activa usa el singular y sin alertas no dice nada', async () => {
    getAlerts.mockResolvedValue(makeAlertsResponse([makeAlert(1)]));
    const { unmount } = render(<InstrumentHeader instrument={makeInstrument()} />);
    expect(await screen.findByRole('link', { name: '1 alerta activa' })).toBeTruthy();
    unmount();

    getAlerts.mockResolvedValue(makeAlertsResponse([]));
    render(<InstrumentHeader instrument={makeInstrument()} />);
    await waitFor(() => expect(getAlerts).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId('active-alerts')).toBeNull();
  });

  it('si la API de alertas falla, la ficha sigue con su botón y sin número', async () => {
    getAlerts.mockRejectedValue(new Error('caída'));

    render(<InstrumentHeader instrument={makeInstrument()} />);

    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'Crear alerta' })).toBeTruthy();
    expect(screen.queryByTestId('active-alerts')).toBeNull();
  });

  it('"Crear alerta" abre el formulario con el instrumento ya puesto', async () => {
    render(<InstrumentHeader instrument={makeInstrument()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Crear alerta' }));

    const dialog = await screen.findByRole('dialog', { name: 'Nueva alerta' });
    expect(dialog.textContent).toContain('AAPL');
    expect(dialog.textContent).toContain('Apple Inc.');
    // Con el instrumento puesto no hay buscador.
    expect(screen.queryByRole('combobox', { name: 'Buscar instrumentos' })).toBeNull();
  });
});
