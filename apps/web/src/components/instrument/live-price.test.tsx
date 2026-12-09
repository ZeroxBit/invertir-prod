// @vitest-environment jsdom
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeQuote } from '@/lib/realtime/test-utils';
import { LivePrice } from './live-price';
import { makeForex, makeInstrument } from './test-fixtures';

let socket: FakeSocket;

beforeEach(() => {
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

const text = () => (document.body.textContent ?? '').replaceAll(' ', ' ');

describe('LivePrice', () => {
  it('muestra el precio grande, el cambio y el porcentaje, y cuándo se actualizó', () => {
    render(<LivePrice instrument={makeInstrument()} />);

    expect(text()).toContain('USD 353.20');
    expect(text()).toContain('+1.62 (+0.46%)');
    expect(text()).toContain('Actualizado:');
    const time = document.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe('2026-12-01T15:00:00.000Z');
  });

  it('el cambio lleva el color y el texto de la tendencia', () => {
    const { container } = render(
      <LivePrice
        instrument={makeInstrument({
          quote: makeQuote('AAPL', { price: 100, change: -2, changePercent: -1.96 }),
        })}
      />,
    );

    expect(container.querySelector('[data-trend]')?.getAttribute('data-trend')).toBe('down');
    expect(text()).toContain('Baja:');
  });

  it('se actualiza solo con las cotizaciones en vivo', async () => {
    render(<LivePrice instrument={makeInstrument()} />);
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });

    act(() => {
      socket.receive(
        WS_EVENTS.quote,
        makeQuote('AAPL', { price: 360.5, change: 8.92, changePercent: 2.54, minutes: 5 }),
      );
    });

    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);
    expect(text()).toContain('USD 360.50');
    expect(text()).toContain('+8.92 (+2.54%)');
  });

  it('no sustituye la cotización por otra más antigua', async () => {
    render(<LivePrice instrument={makeInstrument()} />);
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });

    act(() => {
      socket.receive(WS_EVENTS.quote, makeQuote('AAPL', { price: 1, minutes: -30 }));
    });

    expect(text()).toContain('USD 353.20');
  });

  it('una divisa va sin moneda y con 5 decimales', () => {
    render(<LivePrice instrument={makeForex()} />);

    expect(text()).toContain('1.08058');
    expect(text()).not.toContain('USD 1.08');
    expect(text()).toContain('-0.00684 (-0.63%)');
  });

  it('sin cotización dice "Sin cotización disponible"', () => {
    render(<LivePrice instrument={makeInstrument({ quote: null })} />);

    expect(screen.getByText('Sin cotización disponible')).toBeTruthy();
    expect(document.querySelector('time')).toBeNull();
  });

  it('con una cotización que llega después de no tener ninguna, la muestra', async () => {
    render(<LivePrice instrument={makeInstrument({ quote: null })} />);
    await act(async () => {
      socket.receive('connect');
      await flushMicrotasks();
    });

    act(() => {
      socket.receive(
        WS_EVENTS.quote,
        makeQuote('AAPL', { price: 200, change: 1, changePercent: 0.5 }),
      );
    });

    expect(screen.queryByText('Sin cotización disponible')).toBeNull();
    expect(text()).toContain('USD 200.00');
  });
});

describe('LivePrice: cotización guardada (instrumento sin seguimiento)', () => {
  it('con tracked = false dice "Última cotización guardada" y "Cotización del <fecha>"', () => {
    render(<LivePrice instrument={makeInstrument({ tracked: false })} />);

    expect(screen.getByTestId('saved-quote').textContent).toBe('Última cotización guardada');
    expect(text()).toContain('USD 353.20');
    expect(text()).toContain('Cotización del');
    expect(text()).not.toContain('Actualizado:');
    expect(document.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-12-01T15:00:00.000Z',
    );
  });

  it('un instrumento en seguimiento no lleva la etiqueta y sigue diciendo "Actualizado:"', () => {
    render(<LivePrice instrument={makeInstrument({ tracked: true })} />);

    expect(screen.queryByTestId('saved-quote')).toBeNull();
    expect(text()).toContain('Actualizado:');
    expect(text()).not.toContain('Cotización del');
  });

  it('sin la propiedad tracked (otras pantallas) se comporta como en seguimiento', () => {
    render(
      <LivePrice
        instrument={{
          symbol: 'AAPL',
          currency: 'USD',
          type: 'stock',
          quote: makeInstrument().quote,
        }}
      />,
    );

    expect(screen.queryByTestId('saved-quote')).toBeNull();
    expect(text()).toContain('Actualizado:');
  });

  it('sin cotización no hay nada que etiquetar: solo "Sin cotización disponible"', () => {
    render(<LivePrice instrument={makeInstrument({ tracked: false, quote: null })} />);

    expect(screen.queryByTestId('saved-quote')).toBeNull();
    expect(screen.getByText('Sin cotización disponible')).toBeTruthy();
  });
});

describe('LivePrice: cotización de una sesión (ETF irlandeses con solo velas diarias)', () => {
  const cspx = (overrides: Parameters<typeof makeInstrument>[0] = {}) =>
    makeInstrument({
      symbol: 'CSPX.L',
      name: 'iShares Core S&P 500 UCITS ETF',
      type: 'etf',
      currency: 'USD',
      intraday: false,
      quote: makeQuote('CSPX.L', { updatedAt: '2026-12-04T00:00:00.000Z' }),
      ...overrides,
    });

  it('dice "Cierre del <fecha de la sesión>" en UTC, sin una hora local que confunda', () => {
    render(<LivePrice instrument={cspx()} />);

    expect(text()).toContain('Cierre del 4 dic 2026');
    expect(text()).not.toContain('Actualizado:');
    expect(text()).not.toMatch(/18:00|3 dic/);
    expect(document.querySelector('time')?.getAttribute('datetime')).toBe(
      '2026-12-04T00:00:00.000Z',
    );
  });

  it('EXUS.DE (Xetra, euros): precio en EUR y "Cierre del <fecha de la sesión>", sin hora local', () => {
    render(
      <LivePrice
        instrument={makeInstrument({
          symbol: 'EXUS.DE',
          name: 'Xtrackers MSCI World ex USA UCITS ETF 1C',
          type: 'etf',
          currency: 'EUR',
          intraday: false,
          quote: makeQuote('EXUS.DE', {
            price: 40.54,
            change: 0.13,
            changePercent: 0.32,
            updatedAt: '2026-12-08T00:00:00.000Z',
          }),
        })}
      />,
    );

    expect(text()).toContain('EUR 40.54');
    expect(text()).toContain('+0.13 (+0.32%)');
    expect(text()).toContain('Cierre del 8 dic 2026');
    expect(text()).not.toContain('Actualizado:');
    expect(text()).not.toMatch(/18:00|7 dic/);
  });

  it('sin seguimiento sigue diciendo "Cotización del" pero con la fecha de la sesión', () => {
    render(<LivePrice instrument={cspx({ tracked: false })} />);

    expect(text()).toContain('Cotización del 4 dic 2026');
  });

  it('un instrumento con velas intradía conserva la hora local aunque sea medianoche UTC', () => {
    render(
      <LivePrice
        instrument={makeInstrument({
          quote: makeQuote('AAPL', { updatedAt: '2026-12-04T00:00:00.000Z' }),
        })}
      />,
    );

    expect(text()).toContain('Actualizado:');
    expect(text()).not.toContain('Cierre del');
    expect(document.querySelector('time')?.textContent).toMatch(/:\d\d/);
  });

  it('sin la propiedad intraday se deduce de la hora (medianoche UTC, no divisa)', () => {
    render(
      <LivePrice
        instrument={{
          symbol: 'EXUS.DE',
          currency: 'EUR',
          type: 'etf',
          quote: makeQuote('EXUS.DE', { updatedAt: '2026-12-04T00:00:00.000Z' }),
        }}
      />,
    );

    expect(text()).toContain('Cierre del 4 dic 2026');
  });
});

describe('LivePrice: peniques de Londres', () => {
  it('un precio en GBX se escribe con GBX, como en el resto de la web (no GBp)', () => {
    render(
      <LivePrice
        instrument={makeInstrument({
          symbol: 'CSPX.L',
          type: 'etf',
          currency: 'GBX',
          quote: makeQuote('CSPX.L', { price: 61531.5, change: 120, changePercent: 0.2 }),
        })}
      />,
    );

    expect(text()).toContain('61,531.50 GBX');
    expect(text()).not.toContain('GBp');
  });
});
