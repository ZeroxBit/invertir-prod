// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithFavorites, setupFavorites } from '@/components/favorites/test-helpers';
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
    // Orden en el móvil: símbolo y etiqueta; nombre; datos; y después los botones.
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

describe('InstrumentHeader: favoritos', () => {
  const actions = () => within(screen.getByTestId('instrument-actions'));
  const buttonNames = () =>
    within(screen.getByTestId('instrument-actions'))
      .getAllByRole('button')
      .map((button) => button.textContent);

  it('el botón «Añadir a favoritos» es el PRIMERO de la fila de acciones, antes de «Crear alerta» y «Añadir al portafolio»', async () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<InstrumentHeader instrument={makeInstrument()} />, store);

    expect(buttonNames()).toEqual(['Añadir a favoritos', 'Crear alerta', 'Añadir al portafolio']);
    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
  });

  it('ya no hay una estrella suelta junto al título', async () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(<InstrumentHeader instrument={makeInstrument()} />, store);

    const titleRow = screen.getByRole('heading', { level: 1 }).parentElement as HTMLElement;
    expect(within(titleRow).queryByRole('button')).toBeNull();
    expect(titleRow.querySelector('svg')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Añadir AAPL a favoritos' })).toBeNull();
    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
  });

  it('con favorito: «En favoritos», pulsado, con estrella llena y título «Quitar de favoritos»', async () => {
    const { store } = setupFavorites(['AAPL']);
    renderWithFavorites(<InstrumentHeader instrument={makeInstrument()} />, store);

    const favorite = actions().getByRole('button', { name: 'En favoritos' });
    expect(favorite.getAttribute('aria-pressed')).toBe('true');
    expect(favorite.title).toBe('Quitar de favoritos');
    expect(favorite.querySelector('svg')?.getAttribute('fill')).toBe('currentColor');
    expect(favorite.querySelector('svg')?.getAttribute('class')).toContain('text-accent');
    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
  });

  it('añade y quita con el mismo botón, con los datos del instrumento para "Mis favoritos"', async () => {
    const { api, store } = setupFavorites([]);
    renderWithFavorites(<InstrumentHeader instrument={makeInstrument()} />, store);

    await act(async () => {
      fireEvent.click(actions().getByRole('button', { name: 'Añadir a favoritos' }));
      await store.settled();
    });
    expect(actions().getByRole('button', { name: 'En favoritos' })).toBeTruthy();
    expect(api.callsOf('add')).toEqual(['AAPL']);
    expect(store.getSnapshot().items.map((item) => item.instrument.symbol)).toEqual(['AAPL']);

    await act(async () => {
      fireEvent.click(actions().getByRole('button', { name: 'En favoritos' }));
      await store.settled();
    });
    expect(actions().getByRole('button', { name: 'Añadir a favoritos' })).toBeTruthy();
    expect(api.callsOf('remove')).toEqual(['AAPL']);
    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
  });

  it('con el tope de 30, el botón se deshabilita y lo explica a su lado', async () => {
    const { store } = setupFavorites(Array.from({ length: 30 }, (_, index) => `S${index}`));
    renderWithFavorites(<InstrumentHeader instrument={makeInstrument()} />, store);

    const blocked = actions().getByRole('button', {
      name: 'Añadir a favoritos',
    }) as HTMLButtonElement;
    expect(blocked.disabled).toBe(true);
    expect(blocked.title).toBe('Máximo 30 favoritos');
    expect(actions().getByText('Máximo 30 favoritos').className).not.toContain('sr-only');
    // Los otros botones siguen activos.
    expect(
      (actions().getByRole('button', { name: 'Crear alerta' }) as HTMLButtonElement).disabled,
    ).toBe(false);
    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
  });

  it('un ETF también se puede marcar', async () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(
      <InstrumentHeader instrument={makeInstrument({ symbol: 'SPY', type: 'etf' })} />,
      store,
    );

    expect(buttonNames()).toEqual(['Añadir a favoritos', 'Crear alerta', 'Añadir al portafolio']);
    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
  });

  it.each([
    ['una divisa', makeForex(), ['Crear alerta']],
    ['un índice', makeInstrument({ symbol: 'SPX', type: 'index' }), []],
    [
      'una criptomoneda',
      makeInstrument({ symbol: 'BTC/USD', type: 'crypto' }),
      ['Crear alerta', 'Añadir al portafolio'],
    ],
  ] as const)(
    'con %s no hay botón de favoritos (solo los otros que admite)',
    (_name, instrument, rest) => {
      const { store } = setupFavorites([]);
      renderWithFavorites(<InstrumentHeader instrument={instrument} />, store);

      expect(screen.queryByRole('button', { name: /favoritos/ })).toBeNull();
      expect(
        within(screen.getByTestId('instrument-actions'))
          .queryAllByRole('button')
          .map((button) => button.textContent),
      ).toEqual(rest);
    },
  );

  it('sin proveedor de favoritos no hay botón de favoritos', async () => {
    render(<InstrumentHeader instrument={makeInstrument()} />);

    expect(screen.queryByRole('button', { name: /favoritos/ })).toBeNull();
    expect(buttonNames()).toEqual(['Crear alerta', 'Añadir al portafolio']);
    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
  });

  it('un instrumento sin seguimiento se puede marcar igual (al marcarlo el worker lo empieza a seguir)', async () => {
    const { store } = setupFavorites([]);
    renderWithFavorites(
      <InstrumentHeader
        instrument={makeInstrument({ tracked: false, quote: null, stats: null })}
      />,
      store,
    );

    expect(actions().getByRole('button', { name: 'Añadir a favoritos' })).toBeTruthy();
    await waitFor(() => expect(getAlerts).toHaveBeenCalled());
  });
});
