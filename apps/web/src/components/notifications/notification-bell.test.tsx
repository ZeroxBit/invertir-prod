// @vitest-environment jsdom
import { WS_EVENTS } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationsStore } from '@/lib/alerts/notifications-store';
import { NotificationsProvider, REFRESH_MIN_INTERVAL_MS } from '@/lib/alerts/provider';
import { makeNotificationsResponse } from '@/lib/alerts/test-utils';
import { RealtimeClient, getRealtimeClient, setRealtimeClient, useLiveQuote } from '@/lib/realtime';
import { FakeSocket, flushMicrotasks, makeNotification } from '@/lib/realtime/test-utils';
import { ApiError } from '@/lib/api';
import { NotificationBell, bellLabel, unreadBadgeText } from './notification-bell';
import { makeHarness, note, renderWithNotifications } from './test-helpers';

const pathname = vi.hoisted(() => ({ current: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => pathname.current }));

beforeEach(() => {
  pathname.current = '/';
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setRealtimeClient(null);
});

const bell = () => screen.getByRole('button', { name: /^Avisos de alertas/ });
const panel = () => screen.queryByRole('dialog', { name: 'Avisos de alertas' });

/** Renderiza la campana con avisos y espera a que la lista cargue (el contador sale con ella). */
async function setup(items = [note(1), note(2)]) {
  const harness = makeHarness(items);
  const view = renderWithNotifications(<NotificationBell />, harness);
  await act(async () => {
    await harness.store.refetch();
  });
  return { ...harness, ...view };
}

describe('contador', () => {
  it('textos: "9+" a partir de 10 y nombre accesible con el número exacto', () => {
    expect(unreadBadgeText(3)).toBe('3');
    expect(unreadBadgeText(9)).toBe('9');
    expect(unreadBadgeText(10)).toBe('9+');
    expect(bellLabel(0)).toBe('Avisos de alertas');
    expect(bellLabel(12)).toBe('Avisos de alertas, 12 sin leer');
  });

  it('sin proveedor de avisos no pinta nada', () => {
    const { container } = render(<NotificationBell />);

    expect(container.firstChild).toBeNull();
  });

  it('sin avisos sin leer, el botón no lleva contador', async () => {
    await setup([note(1, { readAt: '2026-12-02T16:00:00Z' })]);

    expect(bell().getAttribute('aria-label')).toBe('Avisos de alertas');
    expect(screen.queryByTestId('unread-count')).toBeNull();
  });

  it('con avisos sin leer, muestra el número y lo dice en el nombre accesible', async () => {
    await setup([note(1), note(2), note(3)]);

    expect(screen.getByTestId('unread-count').textContent).toBe('3');
    expect(bell().getAttribute('aria-label')).toBe('Avisos de alertas, 3 sin leer');
  });

  it('con más de 9 muestra "9+" y el nombre accesible conserva el número', async () => {
    const items = Array.from({ length: 12 }, (_, index) => note(index + 1));
    const harness = makeHarness(items);
    harness.list.mockResolvedValue(
      makeNotificationsResponse(items.slice(0, 8), { unreadCount: 12 }),
    );
    renderWithNotifications(<NotificationBell />, harness);
    await act(async () => {
      await harness.store.refetch();
    });

    expect(screen.getByTestId('unread-count').textContent).toBe('9+');
    expect(bell().getAttribute('aria-label')).toBe('Avisos de alertas, 12 sin leer');
  });
});

describe('panel', () => {
  it('se abre con el botón, se enlaza con aria-controls y se cierra con Escape devolviendo el foco', async () => {
    await setup();

    fireEvent.click(bell());
    expect(bell().getAttribute('aria-expanded')).toBe('true');
    expect(bell().getAttribute('aria-controls')).toBe(panel()?.id);

    fireEvent.keyDown(panel()!, { key: 'Escape' });

    expect(panel()).toBeNull();
    expect(bell().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(bell());
  });

  it('cada aviso dice qué se cumplió, a qué precio, cuándo y enlaza a la ficha', async () => {
    await setup([note(1)]);
    fireEvent.click(bell());

    const item = within(panel()!).getByRole('listitem');
    expect(item.textContent).toContain('AAPL: Precio por encima de 200 USD');
    expect(item.textContent).toMatch(/precio USD.200\.50/);
    expect(item.querySelector('time')?.getAttribute('datetime')).toBe(note(1).createdAt);
    expect(within(item).getByRole('link').getAttribute('href')).toBe('/instrumento/AAPL');
  });

  it('un aviso sin leer lo dice con texto y no solo con color', async () => {
    await setup([note(2), note(1, { readAt: '2026-12-02T16:00:00Z' })]);
    fireEvent.click(bell());

    const [unread, read] = within(panel()!).getAllByRole('listitem');
    expect(unread?.textContent).toContain('Sin leer');
    expect(read?.textContent).not.toContain('Sin leer');
  });

  it('un aviso con precio simulado lo dice siempre', async () => {
    await setup([note(1, { simulated: true })]);
    fireEvent.click(bell());

    expect(within(panel()!).getByRole('listitem').textContent).toContain('precio simulado');
  });

  it('un clic fuera lo cierra, y también un cambio de ruta', async () => {
    const { rerender } = await setup();
    fireEvent.click(bell());
    fireEvent.pointerDown(document.body);
    expect(panel()).toBeNull();

    fireEvent.click(bell());
    expect(panel()).not.toBeNull();
    pathname.current = '/alertas';
    rerender(<NotificationBell />);
    expect(panel()).toBeNull();
  });

  it('enseña como mucho los 8 últimos y enlaza a /alertas', async () => {
    const items = Array.from({ length: 12 }, (_, index) => note(index + 1));
    await setup(items);
    fireEvent.click(bell());

    expect(within(panel()!).getAllByRole('listitem')).toHaveLength(8);
    expect(
      within(panel()!)
        .getByRole('link', { name: 'Ver alertas y todo el historial' })
        .getAttribute('href'),
    ).toBe('/alertas');
  });

  it('sin avisos explica que aparecerán aquí', async () => {
    await setup([]);
    fireEvent.click(bell());

    expect(panel()?.textContent).toContain('Todavía no tienes avisos');
    expect(
      (
        within(panel()!).getByRole('button', {
          name: 'Marcar todo como leído',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('"Marcar todo como leído" llama a la API y limpia el contador', async () => {
    const { markRead } = await setup([note(1), note(2)]);
    fireEvent.click(bell());

    fireEvent.click(within(panel()!).getByRole('button', { name: 'Marcar todo como leído' }));

    await waitFor(() => expect(screen.queryByTestId('unread-count')).toBeNull());
    expect(markRead).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(within(panel()!).queryByText('Sin leer.', { exact: false })).toBeNull();
  });

  it('si no se puede marcar como leído, lo dice y deja el contador como estaba', async () => {
    const { markRead } = await setup([note(1)]);
    markRead.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    fireEvent.click(bell());

    fireEvent.click(within(panel()!).getByRole('button', { name: 'Marcar todo como leído' }));

    expect((await within(panel()!).findByRole('alert')).textContent).toContain(
      'No se pudo marcar como leído',
    );
    expect(screen.getByTestId('unread-count').textContent).toBe('1');
  });

  it('abrir un aviso lo marca como leído y cierra el panel', async () => {
    const { markRead } = await setup([note(1)]);
    fireEvent.click(bell());

    fireEvent.click(within(panel()!).getByRole('link', { name: /AAPL: Precio por encima/ }));

    expect(panel()).toBeNull();
    await waitFor(() => expect(markRead).toHaveBeenCalledWith([1]));
  });
});

describe('en vivo', () => {
  it('un aviso nuevo del WebSocket sube el contador, aparece en el panel y se anuncia', async () => {
    const { realtime } = await setup([note(1)]);
    fireEvent.click(bell());
    expect(within(panel()!).getAllByRole('listitem')).toHaveLength(1);

    act(() => realtime.push(note(2)));

    expect(screen.getByTestId('unread-count').textContent).toBe('2');
    expect(within(panel()!).getAllByRole('listitem')).toHaveLength(2);
    const live = screen.getByTestId('live-message');
    expect(live.textContent).toContain('Alerta disparada');
    expect(live.textContent).toContain('AAPL: Precio por encima de 200 USD');
    expect(live.closest('[aria-live="polite"]')?.getAttribute('role')).toBe('status');
    expect(within(live).getByRole('link', { name: 'Ver AAPL' }).getAttribute('href')).toBe(
      '/instrumento/AAPL',
    );
  });

  it('la región en vivo existe antes del aviso (así los lectores de pantalla lo anuncian)', async () => {
    await setup([]);

    const region = document.querySelector('[aria-live="polite"][role="status"]');
    expect(region).not.toBeNull();
    expect(region?.children).toHaveLength(0);
  });

  it('sin avisos duplicados cuando llega el mismo id por el WebSocket y por la API', async () => {
    const { realtime, list } = await setup([note(1)]);
    fireEvent.click(bell());

    act(() => realtime.push(note(2)));
    act(() => realtime.push(note(2)));
    list.mockResolvedValueOnce(makeNotificationsResponse([note(2), note(1)]));
    realtime.setStatus('offline');
    realtime.setStatus('online');
    await act(async () => {
      await flushMicrotasks();
    });

    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(within(panel()!).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByTestId('unread-count').textContent).toBe('2');
  });

  it('el mensaje en vivo se quita solo y también con su botón', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { realtime } = await setup([]);

    act(() => realtime.push(note(1)));
    expect(screen.queryByTestId('live-message')).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.queryByTestId('live-message')).toBeNull();

    act(() => realtime.push(note(2)));
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar mensaje' }));
    expect(screen.queryByTestId('live-message')).toBeNull();
  });

  it('un aviso simulado se anuncia como "precio simulado"', async () => {
    const { realtime } = await setup([]);

    act(() => realtime.push(note(1, { simulated: true })));

    expect(screen.getByTestId('live-message').textContent).toContain('precio simulado');
  });

  it('reparte cada aviso nuevo al notificador del navegador (una notificación por id)', async () => {
    const harness = makeHarness([], 'granted');
    renderWithNotifications(<NotificationBell />, harness);
    await act(async () => {
      await harness.store.refetch();
    });

    act(() => harness.realtime.push(note(7)));
    act(() => harness.realtime.push(note(7)));

    expect(harness.shown).toEqual(['invertir-alerta-7|AAPL: Precio por encima de 200 USD']);
  });
});

describe('reconexión y vuelta a la pestaña', () => {
  it('al reconectar el WebSocket recupera el aviso que se perdió mientras estaba caído', async () => {
    const { realtime, list } = await setup([note(1)]);
    realtime.setStatus('offline');
    list.mockResolvedValueOnce(makeNotificationsResponse([note(2), note(1)]));

    realtime.setStatus('online');

    await waitFor(() => expect(screen.getByTestId('unread-count').textContent).toBe('2'));
    fireEvent.click(bell());
    expect(within(panel()!).getAllByRole('listitem')).toHaveLength(2);
  });

  it('al volver a la pestaña vuelve a pedir la lista, sin repetirse en menos de 3 s', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { list } = await setup([note(1)]);
    expect(list).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + REFRESH_MIN_INTERVAL_MS + 1);

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      await flushMicrotasks();
    });
    expect(list).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.now() + 500);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await flushMicrotasks();
    });
    expect(list).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.now() + REFRESH_MIN_INTERVAL_MS);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await flushMicrotasks();
    });
    expect(list).toHaveBeenCalledTimes(3);
  });
});

describe('API caída', () => {
  it('la campana sigue en la cabecera, sin contador, y el panel dice que no se pudo cargar', async () => {
    const harness = makeHarness();
    harness.list.mockRejectedValue(new ApiError(0, null, { kind: 'network' }));
    renderWithNotifications(<NotificationBell />, harness);
    await act(async () => {
      await harness.store.refetch();
    });

    expect(bell()).toBeTruthy();
    expect(screen.queryByTestId('unread-count')).toBeNull();
    fireEvent.click(bell());
    expect(within(panel()!).getByRole('alert').textContent).toBe(
      'No se pudieron cargar los avisos.',
    );
    expect(
      within(panel()!).getByRole('link', { name: 'Ver alertas y todo el historial' }),
    ).toBeTruthy();
  });

  it('"Reintentar" vuelve a pedir la lista y se recupera', async () => {
    const harness = makeHarness([note(1)]);
    harness.list.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    renderWithNotifications(<NotificationBell />, harness);
    await act(async () => {
      await harness.store.refetch();
    });
    fireEvent.click(bell());

    fireEvent.click(within(panel()!).getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(within(panel()!).getAllByRole('listitem')).toHaveLength(1));
    expect(screen.getByTestId('unread-count').textContent).toBe('1');
  });

  it('mientras carga la primera vez, el panel muestra un estado de carga', () => {
    const harness = makeHarness();
    harness.list.mockImplementation(() => new Promise(() => {}));
    renderWithNotifications(<NotificationBell />, harness);

    fireEvent.click(bell());

    expect(panel()?.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(panel()?.textContent).toContain('Cargando avisos');
  });
});

describe('conexión compartida con las cotizaciones', () => {
  it('con el cliente de tiempo real real, la campana y las cotizaciones usan un solo socket', async () => {
    const socket = new FakeSocket();
    const createSocket = vi.fn(() => socket);
    setRealtimeClient(new RealtimeClient({ createSocket }));
    const list = vi.fn(async () => makeNotificationsResponse([]));
    const store = new NotificationsStore({
      api: { list, markRead: async () => ({ unreadCount: 0 }) },
      realtime: getRealtimeClient(),
    });

    function Price() {
      const quote = useLiveQuote('AAPL');
      return <p>{quote ? 'con cotización' : 'sin cotización'}</p>;
    }
    render(
      <NotificationsProvider store={store}>
        <NotificationBell />
        <Price />
      </NotificationsProvider>,
    );
    act(() => socket.receive('connect'));
    await act(async () => {
      await flushMicrotasks();
    });

    expect(createSocket).toHaveBeenCalledTimes(1);
    expect(socket.sentOf(WS_EVENTS.subscribe)).toEqual([{ symbols: ['AAPL'] }]);

    act(() => socket.receive(WS_EVENTS.notification, makeNotification(9)));
    expect(screen.getByTestId('unread-count').textContent).toBe('1');
  });
});
