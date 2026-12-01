// @vitest-environment jsdom
import { WS_EVENTS, type OverviewSectionId } from '@invertir/shared';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Table, TBody } from '@/components/ui';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeQuote } from '@/lib/realtime/test-utils';
import { AAPL, EURUSD, SAMPLE_OVERVIEW, SPY } from './fixtures';
import { IndexCard } from './index-card';
import { LiveStatus } from './live-status';
import { MarketsOverview } from './markets-overview';
import { MoverRow } from './mover-row';
import { QuoteRow } from './quote-row';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

let socket: FakeSocket;

/** Abre la conexión simulada y deja correr el envío agrupado de suscripciones. */
const connect = () =>
  act(async () => {
    socket.receive('connect');
    await flushMicrotasks();
  });

const emit = (quote: ReturnType<typeof makeQuote>) =>
  act(() => {
    socket.receive(WS_EVENTS.quote, quote);
  });

function renderRow(sectionId: OverviewSectionId = 'stocks') {
  const item = sectionId === 'forex' ? EURUSD : AAPL;
  render(
    <Table>
      <TBody>
        <QuoteRow item={item} sectionId={sectionId} />
      </TBody>
    </Table>,
  );
  return screen.getByRole('link', { name: item.instrument.symbol }).closest('tr') as HTMLElement;
}

/** Atributo `data-trend` de los `PriceChange` de un contenedor, en orden. */
const trends = (element: HTMLElement) =>
  [...element.querySelectorAll<HTMLElement>('[data-trend]')].map((node) => node.dataset.trend);

beforeEach(() => {
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
});

describe('QuoteRow en vivo', () => {
  it('empieza con la cotización del servidor', () => {
    const row = renderRow();

    expect(row.textContent).toContain('192.50');
    expect(trends(row)).toEqual(['up', 'up']);
  });

  it('actualiza el precio, el cambio y el porcentaje cuando llega una cotización más reciente', async () => {
    const row = renderRow();
    await connect();

    await emit(makeQuote('AAPL', { price: 195.25, change: 5.25, changePercent: 2.76, minutes: 5 }));

    expect(row.textContent).toContain('195.25');
    expect(row.textContent).not.toContain('192.50');
    expect(row.textContent).toContain('Sube: +5.25');
    expect(row.textContent).toContain('Sube: +2.76%');
  });

  it('cambia la tendencia (de verde a rojo) cuando el precio pasa a estar por debajo del cierre', async () => {
    const row = renderRow();
    await connect();
    expect(trends(row)).toEqual(['up', 'up']);

    await emit(makeQuote('AAPL', { price: 185, change: -4.5, changePercent: -2.37, minutes: 5 }));

    expect(trends(row)).toEqual(['down', 'down']);
    expect(row.textContent).toContain('185.00');
    expect(row.textContent).toContain('Baja: -4.50');
    expect(row.textContent).toContain('Baja: -2.37%');
  });

  it('ignora una cotización más antigua que la que ya muestra', async () => {
    const row = renderRow();
    await connect();
    await emit(makeQuote('AAPL', { price: 199, minutes: 10 }));

    await emit(makeQuote('AAPL', { price: 150, minutes: 1 }));

    expect(row.textContent).toContain('199.00');
    expect(row.textContent).not.toContain('150.00');
  });

  it('no cambia con la cotización de otro símbolo', async () => {
    const row = renderRow();
    await connect();

    await emit(makeQuote('MSFT', { price: 999, minutes: 5 }));

    expect(row.textContent).toContain('192.50');
  });

  it('se suscribe a su símbolo y lo suelta al desmontarse', async () => {
    renderRow();
    await connect();
    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);

    cleanup();
    await act(flushMicrotasks);

    expect(socket.sentOf(WS_EVENTS.unsubscribe)).toEqual([{ symbols: ['AAPL'] }]);
  });

  it('formatea una divisa en vivo con 5 decimales', async () => {
    const row = renderRow('forex');
    await connect();

    await emit(
      makeQuote('EUR/USD', { price: 1.0911, change: 0.0016, changePercent: 0.15, minutes: 5 }),
    );

    expect(row.textContent).toContain('1.09110');
  });

  it('destella el precio al cambiar, en el color de la dirección', async () => {
    const animate = vi.fn(() => ({ cancel: () => {} }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { value: animate, configurable: true });
    try {
      renderRow();
      await connect();
      animate.mockClear();

      await emit(makeQuote('AAPL', { price: 195, change: 5, changePercent: 2.6, minutes: 5 }));

      const flashes = animate.mock.calls as unknown as [Keyframe[]][];
      expect(flashes.length).toBeGreaterThan(0);
      expect(
        flashes.every(([keyframes]) =>
          String(keyframes[0]?.backgroundColor).includes('--positive'),
        ),
      ).toBe(true);
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, 'animate');
    }
  });
});

describe('IndexCard en vivo', () => {
  it('muestra el ETF y actualiza precio y tendencia con la cotización en vivo', async () => {
    render(
      <ul>
        <IndexCard item={SPY} />
      </ul>,
    );
    const card = screen.getByRole('listitem');
    await connect();
    expect(card.textContent).toContain('726.40');
    expect(trends(card)).toEqual(['down']);

    await emit(makeQuote('SPY', { price: 733, change: 1.2, changePercent: 0.16, minutes: 5 }));

    expect(card.textContent).toContain('733.00');
    expect(trends(card)).toEqual(['up']);
  });
});

describe('MoverRow en vivo', () => {
  it('actualiza el precio y el porcentaje de la fila', async () => {
    render(
      <Table>
        <TBody>
          <MoverRow item={AAPL} showVolume />
        </TBody>
      </Table>,
    );
    const row = screen.getByRole('link', { name: 'AAPL' }).closest('tr') as HTMLElement;
    await connect();
    expect(row.textContent).toContain('51.2\u00a0M');

    await emit(makeQuote('AAPL', { price: 180, changePercent: -3.1, minutes: 5 }));

    expect(row.textContent).toContain('180.00');
    expect(trends(row)).toEqual(['down']);
  });
});

describe('LiveStatus', () => {
  it('pasa de "Conectando…" a "En vivo" y a "Sin conexión en tiempo real"', async () => {
    render(<LiveStatus />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Conectando…');

    await connect();
    expect(status.textContent).toBe('En vivo');
    expect(status.dataset.status).toBe('online');

    act(() => socket.receive('disconnect'));
    expect(status.textContent).toBe('Sin conexión en tiempo real');
    expect(status.dataset.status).toBe('offline');
  });
});

describe('portada completa', () => {
  it('suscribe cada símbolo una sola vez aunque salga en varias tablas', async () => {
    render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);
    await connect();

    const subscribed = socket.sentOf(WS_EVENTS.subscribe) as { symbols: string[] }[];
    expect(subscribed).toHaveLength(1);
    const symbols = subscribed[0]?.symbols ?? [];
    // AAPL, MSFT y SPY salen en una sección y en los movers: una sola suscripción cada uno.
    expect(new Set(symbols).size).toBe(symbols.length);
    expect([...symbols].sort()).toEqual(
      ['AAPL', 'BTC/USD', 'CSPX.L', 'DIA', 'EQQQ.L', 'EUR/USD', 'IWM', 'MSFT', 'QQQ', 'SPY'].sort(),
    );
  });

  it('actualiza a la vez todas las apariciones de un símbolo (tabla y movers)', async () => {
    render(<MarketsOverview overview={SAMPLE_OVERVIEW} />);
    await connect();

    await emit(makeQuote('AAPL', { price: 201.5, change: 11.5, changePercent: 6.05, minutes: 5 }));

    const table = within(screen.getByRole('table', { name: 'Acciones' }));
    const movers = within(screen.getByRole('table', { name: 'Más suben' }));
    expect(table.getByText('201.50')).toBeTruthy();
    expect(movers.getByText('201.50')).toBeTruthy();
    expect(within(screen.getByRole('status')).getByText('En vivo')).toBeTruthy();
  });
});
