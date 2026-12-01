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
