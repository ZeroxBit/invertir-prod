// @vitest-environment jsdom
import type { AlertItem, AlertsResponse } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { notifyAlertsChanged } from '@/lib/alerts/events';
import { NotificationsProvider } from '@/lib/alerts/provider';
import { makeAlert, makeAlertsResponse, makeNotificationsResponse } from '@/lib/alerts/test-utils';
import { makeHarness, note, type Harness } from '../notifications/test-helpers';
import { AlertsView } from './alerts-view';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/alertas',
}));

const api = vi.hoisted(() => ({
  getAlerts: vi.fn(),
  updateAlert: vi.fn(),
  deleteAlert: vi.fn(),
  createAlert: vi.fn(),
  previewAlert: vi.fn(),
}));
const searchInstruments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchInstruments,
}));
vi.mock('@/lib/alerts/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/alerts/api')>()),
  ...api,
}));

let harness: Harness;

beforeEach(() => {
  harness = makeHarness([]);
  searchInstruments.mockReset();
  searchInstruments.mockResolvedValue({
    results: [
      { symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', type: 'stock', currency: 'USD' },
    ],
  });
  api.getAlerts.mockReset();
  api.getAlerts.mockImplementation(async () => makeAlertsResponse([]));
  api.updateAlert.mockReset();
  api.deleteAlert.mockReset();
  api.deleteAlert.mockResolvedValue(undefined);
  api.createAlert.mockReset();
  api.previewAlert.mockReset();
  api.previewAlert.mockResolvedValue({ value: 190, reference: 200, met: false, at: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function renderView(response: Partial<AlertsResponse> & { items?: AlertItem[] } = {}) {
  const { items = [], ...rest } = response;
  api.getAlerts.mockImplementation(async () => makeAlertsResponse(items, rest));
  const view = render(
    <NotificationsProvider store={harness.store} browser={harness.browser}>
      <AlertsView />
    </NotificationsProvider>,
  );
  await act(async () => {
    await harness.store.refetch();
  });
  await screen.findByRole('heading', { name: 'Tus alertas' });
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  return view;
}

const card = (id: number) => document.querySelector<HTMLElement>(`[data-alert-id="${id}"]`)!;

describe('estados de una alerta', () => {
  it('"Activa": se comprueba y no necesita explicación', async () => {
    await renderView({ items: [makeAlert(1)] });

    expect(within(card(1)).getByTestId('alert-state').textContent).toBe('Activa');
    expect(card(1).getAttribute('data-state')).toBe('active');
    expect(card(1).textContent).toContain('Precio por encima de 200 USD');
  });

  it('"En espera" (armed = false) explica que avisará al dejar de cumplirse y volver a cruzar', async () => {
    await renderView({ items: [makeAlert(1, { armed: false })] });

    expect(within(card(1)).getByTestId('alert-state').textContent).toBe('En espera');
    expect(card(1).textContent).toContain('La condición ya se cumplía al activar la alerta');
    expect(card(1).textContent).toContain('deje de cumplirse y vuelva a cruzar');
    expect(card(1).textContent).not.toContain('siguiente sesión');
  });

  it('"En espera" de un cambio % añade que se rearma en la siguiente sesión', async () => {
    await renderView({
      items: [
        makeAlert(1, {
          armed: false,
          condition: { kind: 'change_percent', direction: 'above', threshold: '3' },
        }),
      ],
    });

    expect(card(1).textContent).toContain('Sube más de un 3 % en el día');
    expect(card(1).textContent).toContain('desde la siguiente sesión');
  });

  it('"Pausada": no se comprueba hasta reactivarla', async () => {
    await renderView({ items: [makeAlert(1, { status: 'paused' })] });

    expect(within(card(1)).getByTestId('alert-state').textContent).toBe('Pausada');
    expect(card(1).textContent).toContain('No se comprueba');
  });

  it('"Disparada": dice la fecha y el valor del disparo', async () => {
    await renderView({
      items: [
        makeAlert(1, {
          status: 'triggered',
          triggeredAt: '2026-12-02T16:30:00.000Z',
          triggeredValue: 201.25,
        }),
      ],
    });

    expect(within(card(1)).getByTestId('alert-state').textContent).toBe('Disparada');
    expect(card(1).textContent).toContain('Ya avisó una vez');
    expect(card(1).querySelector('time[datetime="2026-12-02T16:30:00.000Z"]')).not.toBeNull();
    expect(card(1).textContent).toMatch(/con USD.201\.25/);
  });

  it('el estado se distingue por texto, no solo por color', async () => {
    await renderView({
      items: [
        makeAlert(1),
        makeAlert(2, { armed: false }),
        makeAlert(3, { status: 'paused' }),
        makeAlert(4, { status: 'triggered' }),
      ],
    });

    const labels = [1, 2, 3, 4].map(
      (id) => within(card(id)).getByTestId('alert-state').textContent,
    );
    expect(labels).toEqual(['Activa', 'En espera', 'Pausada', 'Disparada']);
  });

  it('muestra el último valor visto y cuándo; sin comprobar todavía, lo dice', async () => {
    await renderView({
      items: [
        makeAlert(1),
        makeAlert(2, { lastValue: null, lastEvaluatedAt: null }),
        makeAlert(3, {
          condition: { kind: 'rsi', direction: 'below', threshold: '30' },
          lastValue: 44.26,
        }),
        makeAlert(4, {
          condition: { kind: 'change_percent', direction: 'below', threshold: '-3' },
          lastValue: -1.2,
        }),
      ],
    });

    expect(card(1).textContent).toMatch(/Último valor visto.*USD.190\.50/);
    expect(card(1).querySelector('time[datetime="2026-12-02T15:00:00.000Z"]')).not.toBeNull();
    expect(card(2).textContent).toContain('Aún no se ha comprobado');
    expect(card(3).textContent).toContain('RSI (14) diario por debajo de 30');
    expect(card(3).textContent).toContain('44.3');
    expect(card(4).textContent).toContain('-1.20%');
  });
});

describe('hora de la última comprobación', () => {
  const cspx = {
    symbol: 'CSPX.L',
    name: 'iShares Core S&P 500 UCITS ETF',
    exchange: 'LSE',
    type: 'etf',
    currency: 'USD',
  } as const;

  it('la de un ETF con solo velas diarias (00:00 UTC) es la fecha de la sesión, sin hora', async () => {
    await renderView({
      items: [makeAlert(1, { instrument: cspx, lastEvaluatedAt: '2026-12-04T00:00:00.000Z' })],
    });

    const time = card(1).querySelector('time[datetime="2026-12-04T00:00:00.000Z"]');
    expect(time?.textContent).toBe('4 dic 2026');
  });

  it('la hora del disparo es un instante real: sigue en hora local aunque sea medianoche UTC', async () => {
    await renderView({
      items: [
        makeAlert(1, {
          instrument: cspx,
          status: 'triggered',
          triggeredAt: '2026-12-04T00:00:00.000Z',
          triggeredValue: 201,
        }),
      ],
    });

    const times = [...card(1).querySelectorAll('time[datetime="2026-12-04T00:00:00.000Z"]')];
    expect(times.some((time) => /:\d\d/.test(time.textContent ?? ''))).toBe(true);
  });
});

describe('lista', () => {
  it('muestra el límite visible (n de 50) y cada cuánto se comprueban', async () => {
    await renderView({
      items: [makeAlert(1), makeAlert(2)],
      quoteIntervalSeconds: 900,
    });

    expect(screen.getByTestId('alert-count').textContent).toBe('2 de 50 alertas');
    const info = screen.getByRole('heading', { name: 'Cómo se comprueban' }).parentElement!;
    expect(info.textContent).toContain(
      'Se comprueban con cada cotización nueva, aproximadamente cada 15 minutos.',
    );
    expect(info.textContent).toContain('una vez al día');
    expect(info.textContent).toContain(
      'Un cruce que se deshace entre dos comprobaciones no se detecta',
    );
  });

  it('sin el intervalo conocido lo dice sin inventar un número', async () => {
    await renderView({ items: [], quoteIntervalSeconds: null });

    const text = screen.getByRole('heading', { name: 'Cómo se comprueban' }).parentElement
      ?.textContent;
    expect(text).toContain('Se comprueban con cada cotización nueva. Los ETF irlandeses');
    expect(text).not.toContain('aproximadamente');
  });

  it('con precios simulados avisa de que las alertas no son reales', async () => {
    await renderView({ items: [], marketDataKind: 'mock' });

    expect(screen.getByRole('note').textContent).toContain('Precios simulados');
    expect(screen.getByRole('note').textContent).toContain('no son reales');
  });

  it('con datos reales no pinta el aviso de simulación', async () => {
    await renderView({ items: [], marketDataKind: 'real' });

    expect(screen.queryByRole('note')).toBeNull();
  });

  it('sin alertas explica qué hacer y ofrece crear la primera', async () => {
    await renderView({ items: [] });

    expect(screen.getByText('Todavía no tienes alertas.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Crear una alerta' }));
    expect(screen.getByRole('dialog', { name: 'Nueva alerta' })).toBeTruthy();
  });

  it('en el máximo deshabilita "Nueva alerta" y lo explica', async () => {
    const items = Array.from({ length: 50 }, (_, index) => makeAlert(index + 1));
    await renderView({ items });

    expect(
      (screen.getByRole('button', { name: 'Nueva alerta' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(screen.getByText(/Llegaste al máximo de 50 alertas/)).toBeTruthy();
    expect(screen.getByTestId('alert-count').textContent).toBe('50 de 50 alertas');
  });

  it('mientras carga muestra un estado de carga y no el vacío', () => {
    api.getAlerts.mockImplementation(() => new Promise(() => {}));
    render(
      <NotificationsProvider store={harness.store} browser={harness.browser}>
        <AlertsView />
      </NotificationsProvider>,
    );

    expect(document.querySelector('[aria-busy="true"]')?.textContent).toContain('Cargando alertas');
    expect(screen.queryByText('Todavía no tienes alertas.')).toBeNull();
  });

  it('con la API caída muestra el error, no rompe el resto y se recupera al reintentar', async () => {
    api.getAlerts.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    render(
      <NotificationsProvider store={harness.store} browser={harness.browser}>
        <AlertsView />
      </NotificationsProvider>,
    );

    expect(
      (await screen.findByText('No se pudieron cargar las alertas.')).getAttribute('role'),
    ).toBe('alert');
    expect(screen.getByRole('heading', { name: 'Historial de avisos' })).toBeTruthy();
    api.getAlerts.mockImplementation(async () => makeAlertsResponse([makeAlert(1)]));

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(card(1)).toBeTruthy());
  });

  it('si falla un refresco conserva lo que había y lo dice', async () => {
    await renderView({ items: [makeAlert(1)] });

    api.getAlerts.mockRejectedValue(new ApiError(0, null, { kind: 'timeout' }));
    await act(async () => notifyAlertsChanged());

    expect(await screen.findByText(/No se pudo actualizar la lista/)).toBeTruthy();
    expect(card(1)).toBeTruthy();
  });

  it('vuelve a pedir las alertas cuando llega un aviso nuevo (una alerta se disparó)', async () => {
    await renderView({ items: [makeAlert(1)] });
    expect(api.getAlerts).toHaveBeenCalledTimes(1);
    api.getAlerts.mockImplementation(async () =>
      makeAlertsResponse([
        makeAlert(1, {
          status: 'triggered',
          triggeredAt: '2026-12-02T16:00:00.000Z',
          triggeredValue: 201,
        }),
      ]),
    );

    act(() => harness.realtime.push(note(5, { alertId: 1 })));

    await waitFor(() =>
      expect(within(card(1)).getByTestId('alert-state').textContent).toBe('Disparada'),
    );
  });
});

describe('acciones', () => {
  it('pausar: llama a la API, cambia el estado y lo anuncia', async () => {
    await renderView({ items: [makeAlert(1)] });
    api.updateAlert.mockResolvedValue(makeAlert(1, { status: 'paused' }));

    fireEvent.click(within(card(1)).getByRole('button', { name: /^Pausar la alerta/ }));

    await waitFor(() =>
      expect(within(card(1)).getByTestId('alert-state').textContent).toBe('Pausada'),
    );
    expect(api.updateAlert).toHaveBeenCalledWith(1, { status: 'paused' }, expect.anything());
    expect(screen.getByText('Alerta de AAPL pausada.').getAttribute('role')).toBe('status');
    expect(within(card(1)).getByRole('button', { name: /^Reactivar la alerta/ })).toBeTruthy();
  });

  it('reactivar una pausada o disparada; si la condición ya se cumple queda en espera y se explica', async () => {
    await renderView({ items: [makeAlert(1, { status: 'triggered' })] });
    api.updateAlert.mockResolvedValue(makeAlert(1, { status: 'active', armed: false }));

    fireEvent.click(within(card(1)).getByRole('button', { name: /^Reactivar la alerta/ }));

    await waitFor(() =>
      expect(within(card(1)).getByTestId('alert-state').textContent).toBe('En espera'),
    );
    expect(api.updateAlert).toHaveBeenCalledWith(1, { status: 'active' }, expect.anything());
    expect(screen.getByRole('status').textContent).toContain('queda en espera');
  });

  it('un fallo al pausar muestra el mensaje de la API y deja la alerta como estaba', async () => {
    await renderView({ items: [makeAlert(1)] });
    api.updateAlert.mockRejectedValue(
      new ApiError(400, { statusCode: 400, message: 'No se puede pausar.' }),
    );

    fireEvent.click(within(card(1)).getByRole('button', { name: /^Pausar la alerta/ }));

    expect((await screen.findByText('No se puede pausar.')).getAttribute('role')).toBe('alert');
    expect(within(card(1)).getByTestId('alert-state').textContent).toBe('Activa');
    expect(
      (within(card(1)).getByRole('button', { name: /^Pausar la alerta/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });

  it('un doble clic en pausar envía una sola petición y bloquea los botones mientras tanto', async () => {
    await renderView({ items: [makeAlert(1)] });
    let finish!: (value: AlertItem) => void;
    api.updateAlert.mockImplementation(() => new Promise((resolve) => (finish = resolve)));

    const pause = within(card(1)).getByRole('button', { name: /^Pausar la alerta/ });
    fireEvent.click(pause);
    fireEvent.click(pause);

    expect(api.updateAlert).toHaveBeenCalledTimes(1);
    expect(
      (within(card(1)).getByRole('button', { name: /^Editar la alerta/ }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    await act(async () => finish(makeAlert(1, { status: 'paused' })));
  });

  it('borrar pide confirmación; cancelar no borra', async () => {
    await renderView({ items: [makeAlert(1)] });

    fireEvent.click(within(card(1)).getByRole('button', { name: /^Borrar la alerta/ }));
    const dialog = screen.getByRole('dialog', { name: '¿Borrar esta alerta?' });
    expect(dialog.textContent).toContain('AAPL: Precio por encima de 200 USD');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancelar' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.deleteAlert).not.toHaveBeenCalled();
    expect(card(1)).toBeTruthy();
  });

  it('confirmar borra la alerta, la quita de la lista y lo anuncia', async () => {
    await renderView({ items: [makeAlert(1), makeAlert(2)] });
    // Tras borrar, el servidor ya no la devuelve.
    api.getAlerts.mockImplementation(async () => makeAlertsResponse([makeAlert(2)]));
    fireEvent.click(within(card(1)).getByRole('button', { name: /^Borrar la alerta/ }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Borrar alerta' }));
    });

    expect(api.deleteAlert).toHaveBeenCalledWith(1, expect.anything());
    expect(document.querySelector('[data-alert-id="1"]')).toBeNull();
    expect(card(2)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Alerta de AAPL borrada.')).toBeTruthy();
  });

  it('si el borrado falla, el diálogo sigue abierto con el error y la alerta intacta', async () => {
    await renderView({ items: [makeAlert(1)] });
    api.deleteAlert.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    fireEvent.click(within(card(1)).getByRole('button', { name: /^Borrar la alerta/ }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Borrar alerta' }));
    });

    expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toContain(
      'No se pudo conectar con la API',
    );
    expect(card(1)).toBeTruthy();
  });

  it('editar abre el formulario con la alerta cargada', async () => {
    await renderView({ items: [makeAlert(1, { note: 'mi nota' })] });

    fireEvent.click(within(card(1)).getByRole('button', { name: /^Editar la alerta/ }));

    const dialog = screen.getByRole('dialog', { name: 'Editar alerta' });
    expect((within(dialog).getByLabelText('Nota (opcional)') as HTMLInputElement).value).toBe(
      'mi nota',
    );
    expect((within(dialog).getByLabelText('Precio (USD)') as HTMLInputElement).value).toBe('200');
  });

  it('crear una alerta desde la página (con el buscador) la añade y avisa si queda en espera', async () => {
    await renderView({ items: [] });
    api.createAlert.mockResolvedValue(makeAlert(7, { armed: false }));
    api.getAlerts.mockImplementation(async () =>
      makeAlertsResponse([makeAlert(7, { armed: false })]),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Nueva alerta' }));

    fireEvent.change(screen.getByRole('combobox', { name: 'Buscar instrumentos' }), {
      target: { value: 'aapl' },
    });
    fireEvent.click(await screen.findByRole('option', { name: /AAPL/ }));
    fireEvent.change(screen.getByLabelText('Precio (USD)'), { target: { value: '200' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Crear alerta' }));
    });

    expect(api.createAlert.mock.calls[0]?.[0]).toMatchObject({ symbol: 'AAPL' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(card(7)).toBeTruthy());
    expect(within(card(7)).getByTestId('alert-state').textContent).toBe('En espera');
    expect(screen.getByRole('status').textContent).toContain('queda en espera');
  });
});

describe('historial de avisos y notificaciones del navegador', () => {
  it('incluye el historial paginado y la tarjeta de notificaciones del navegador', async () => {
    harness.list.mockResolvedValue(
      makeNotificationsResponse([note(2), note(1)], { nextCursor: 'c1', unreadCount: 2 }),
    );
    await renderView({ items: [] });

    expect(screen.getByRole('heading', { name: 'Historial de avisos' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Notificaciones del navegador' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cargar más' })).toBeTruthy();
    expect(screen.getByText('2 avisos sin leer.')).toBeTruthy();
  });
});
