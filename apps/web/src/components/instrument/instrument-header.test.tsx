// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

beforeEach(() => {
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
