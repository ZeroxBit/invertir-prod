// @vitest-environment jsdom
import type { AlertPreview, CreateAlertPayload, InstrumentSummary } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { ALERTS_CHANGED_EVENT } from '@/lib/alerts/events';
import { makeAlert } from '@/lib/alerts/test-utils';
import { AlertFormDialog } from './alert-form-dialog';
import { PREVIEW_DELAY_MS } from './use-alert-preview';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));

const api = vi.hoisted(() => ({
  previewAlert: vi.fn(),
  createAlert: vi.fn(),
  updateAlert: vi.fn(),
}));
vi.mock('@/lib/alerts/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/alerts/api')>()),
  ...api,
}));
const searchInstruments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchInstruments,
}));

const AAPL: InstrumentSummary = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
};

function preview(overrides: Partial<AlertPreview> = {}): AlertPreview {
  return {
    value: 190.5,
    reference: 200,
    met: false,
    at: '2026-12-02T15:00:00.000Z',
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  api.previewAlert.mockReset();
  api.createAlert.mockReset();
  api.updateAlert.mockReset();
  searchInstruments.mockReset();
  api.previewAlert.mockImplementation(async () => preview());
  api.createAlert.mockImplementation(async (payload: CreateAlertPayload) =>
    makeAlert(99, { condition: payload.condition }),
  );
  api.updateAlert.mockImplementation(async () => makeAlert(1));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/** Deja pasar el retardo de la vista previa y resuelve lo pendiente. */
async function settle(ms = PREVIEW_DELAY_MS) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function open(props: Partial<React.ComponentProps<typeof AlertFormDialog>> = {}) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(<AlertFormDialog open instrument={AAPL} onClose={onClose} onSaved={onSaved} {...props} />);
  return { onClose, onSaved };
}

const kindSelect = () => screen.getByLabelText('Tipo de alerta') as HTMLSelectElement;
const field = (name: string | RegExp) => screen.getByLabelText(name) as HTMLInputElement;
const radio = (name: string) => screen.getByRole('radio', { name }) as HTMLInputElement;
const previewBox = () => screen.getByTestId('alert-preview');
const submit = () =>
  screen.getByRole('button', { name: /^(Crear alerta|Guardar cambios|Guardando)/ });
const type = (label: string | RegExp, value: string) =>
  fireEvent.change(field(label), { target: { value } });

describe('abrir y cerrar', () => {
  it('cerrado no pinta nada; abierto es un diálogo con nombre y descripción', () => {
    const { rerender } = render(
      <AlertFormDialog open={false} instrument={AAPL} onClose={() => {}} />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<AlertFormDialog open instrument={AAPL} onClose={() => {}} />);

    const dialog = screen.getByRole('dialog', { name: 'Nueva alerta' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-describedby')).not.toBeNull();
  });

  it('Cancelar y Escape lo cierran', () => {
    const { onClose } = open();

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('con el instrumento ya puesto lo muestra y no ofrece buscador', () => {
    open();

    expect(screen.getByRole('dialog').textContent).toContain('AAPL');
    expect(screen.getByRole('dialog').textContent).toContain('Apple Inc.');
    expect(screen.queryByRole('combobox', { name: 'Buscar instrumentos' })).toBeNull();
  });

  it('cada apertura empieza limpia', () => {
    const { unmount } = render(<AlertFormDialog open instrument={AAPL} onClose={() => {}} />);
    type('Precio (USD)', '123');
    unmount();

    render(<AlertFormDialog open instrument={AAPL} onClose={() => {}} />);

    expect(field('Precio (USD)').value).toBe('');
  });
});

describe('tipo: precio', () => {
  it('no avisa de cómo lo leyó cuando solo sobran ceros decimales', async () => {
    open();

    type('Precio (USD)', '200.50');
    await settle();

    expect(screen.queryByText(/Se leerá como/)).toBeNull();
    expect(api.previewAlert.mock.calls[0]?.[0].condition.threshold).toBe('200.5');
  });

  it('lee coma o punto, envía el umbral como texto y avisa de cómo lo leyó', async () => {
    open();

    type('Precio (USD)', '200,5');

    expect(screen.getByText('Se leerá como 200.5.')).toBeTruthy();
    await settle();
    expect(api.previewAlert).toHaveBeenCalledTimes(1);
    expect(api.previewAlert.mock.calls[0]?.[0]).toEqual({
      symbol: 'AAPL',
      condition: { kind: 'price', direction: 'above', threshold: '200.5' },
    });
  });

  it('la vista previa dice el valor actual y que la alerta quedará activa si aún no se cumple', async () => {
    open();
    type('Precio (USD)', '200');

    expect(previewBox().getAttribute('data-state')).toBe('loading');
    await settle();

    expect(previewBox().getAttribute('data-state')).toBe('ready');
    expect(previewBox().textContent).toMatch(/Precio ahora: USD.190\.50/);
    expect(previewBox().textContent).toContain('Activa');
    expect(previewBox().textContent).toContain('avisará una vez, cuando se cruce');
  });

  it('si ya se cumple, explica "En espera" ANTES de guardar', async () => {
    api.previewAlert.mockImplementation(async () => preview({ value: 210, met: true }));
    open();
    // El usuario quiere «Por encima» aunque el precio ya esté sobre el umbral: elige a mano.
    fireEvent.click(radio('Por encima'));
    type('Precio (USD)', '200');

    await settle();

    expect(previewBox().textContent).toContain('En espera');
    expect(previewBox().textContent).toContain('La condición ya se cumple ahora');
    expect(previewBox().textContent).toContain('deje de cumplirse y vuelva a cruzar');
    // Una sola frase: la insignia dice "En espera" y el texto no lo repite.
    expect(previewBox().textContent).not.toContain('quedará en espera');
    expect(previewBox().textContent?.match(/en espera/gi)).toHaveLength(1);
    expect(previewBox().textContent).not.toContain('ya se cumplía');
    expect(api.createAlert).not.toHaveBeenCalled();
  });

  it('sin datos del instrumento (met = null) explica que se empezará a seguir al crear la alerta', async () => {
    api.previewAlert.mockImplementation(async () =>
      preview({ value: null, reference: null, met: null, at: null }),
    );
    open();
    type('Precio (USD)', '200');

    await settle();

    expect(previewBox().textContent).toContain(
      'Todavía no hay datos de este instrumento; se empezará a seguir al crear la alerta. Si la condición ya se cumple con el primer precio, quedará en espera.',
    );
  });

  it('si la vista previa falla, lo dice y deja guardar igualmente', async () => {
    api.previewAlert.mockRejectedValue(new ApiError(0, null, { kind: 'network' }));
    open();
    type('Precio (USD)', '200');

    await settle();

    expect(previewBox().getAttribute('data-state')).toBe('error');
    expect(previewBox().textContent).toContain('No se pudo calcular la vista previa');
    expect(previewBox().textContent).toContain('Aun así puedes guardar');
    expect((submit() as HTMLButtonElement).disabled).toBe(false);
  });

  it('con una condición no válida solo pide el valor actual: nunca con lo escrito ni diciendo si se cumple', async () => {
    api.previewAlert.mockImplementation(async () => preview({ met: true }));
    open();

    await settle();
    type('Precio (USD)', 'abc');
    await settle();
    type('Precio (USD)', '0');
    await settle();

    // Una sola petición, con el umbral de relleno: lo escrito no es un número válido.
    expect(api.previewAlert).toHaveBeenCalledTimes(1);
    expect(api.previewAlert.mock.calls[0]?.[0].condition).toEqual({
      kind: 'price',
      direction: 'above',
      threshold: '1',
    });
    expect(previewBox().getAttribute('data-state')).toBe('ready');
    expect(previewBox().textContent).toMatch(/Precio ahora: USD.190\.50/);
    expect(previewBox().textContent).toContain('Escribe un umbral válido');
    expect(previewBox().textContent).not.toContain('En espera');
    expect(previewBox().textContent).not.toContain('Activa');
  });

  it('desde que hay instrumento enseña el valor actual, antes de escribir el umbral', async () => {
    open();

    expect(previewBox().getAttribute('data-state')).toBe('loading');
    await settle();

    expect(previewBox().getAttribute('data-state')).toBe('ready');
    expect(previewBox().textContent).toMatch(/Precio ahora: USD.190\.50/);
    expect(previewBox().textContent).toContain('dato de 2 dic 2026');
    expect((submit() as HTMLButtonElement).disabled).toBe(false);
  });

  it('el valor de relleno de cada tipo se pide una vez, aunque cambie lo escrito', async () => {
    open();
    await settle();
    type('Precio (USD)', 'a');
    await settle();
    type('Precio (USD)', 'ab');
    await settle();
    expect(api.previewAlert).toHaveBeenCalledTimes(1);

    fireEvent.change(kindSelect(), { target: { value: 'rsi' } });
    await settle();
    fireEvent.change(kindSelect(), { target: { value: 'change_percent' } });
    await settle();

    expect(api.previewAlert.mock.calls.map((call) => call[0].condition)).toEqual([
      { kind: 'price', direction: 'above', threshold: '1' },
      { kind: 'rsi', direction: 'above', threshold: '50' },
      { kind: 'change_percent', direction: 'above', threshold: '1' },
    ]);
  });

  it('desde la ficha (instrumento ya elegido) no dice "Elige el instrumento"; sin él, sí', async () => {
    const { unmount } = render(<AlertFormDialog open instrument={AAPL} onClose={() => {}} />);
    expect(previewBox().textContent).not.toContain('Elige el instrumento');
    await settle();
    expect(previewBox().textContent).not.toContain('Elige el instrumento');
    unmount();

    render(<AlertFormDialog open onClose={() => {}} />);
    expect(previewBox().textContent).toContain('Elige el instrumento para ver cómo está ahora.');
    expect(api.previewAlert).toHaveBeenCalledTimes(1); // solo la de AAPL del primer diálogo
  });

  it('el precio debe ser mayor que cero (error visible al salir del campo)', () => {
    open();
    type('Precio (USD)', '0');
    fireEvent.blur(field('Precio (USD)'));

    expect(screen.getByRole('alert').textContent).toBe('El precio debe ser mayor que cero.');
    expect(field('Precio (USD)').getAttribute('aria-invalid')).toBe('true');
  });
});

describe('vista previa: retardo y cancelación', () => {
  it('espera a que se deje de teclear: una sola petición, con el último valor', async () => {
    open();

    type('Precio (USD)', '2');
    await settle(100);
    type('Precio (USD)', '20');
    await settle(100);
    type('Precio (USD)', '200');
    await settle(PREVIEW_DELAY_MS - 1);
    expect(api.previewAlert).not.toHaveBeenCalled();
    await settle(1);

    expect(api.previewAlert).toHaveBeenCalledTimes(1);
    expect(api.previewAlert.mock.calls[0]?.[0].condition.threshold).toBe('200');
  });

  it('un cambio cancela la petición en vuelo y la respuesta tardía no pisa a la actual', async () => {
    const resolvers: Array<(value: AlertPreview) => void> = [];
    const signals: AbortSignal[] = [];
    api.previewAlert.mockImplementation(
      (_payload: unknown, options: { signal: AbortSignal }) =>
        new Promise<AlertPreview>((resolve) => {
          signals.push(options.signal);
          resolvers.push(resolve);
        }),
    );
    open();

    type('Precio (USD)', '200');
    await settle();
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    type('Precio (USD)', '300');
    expect(signals[0]?.aborted).toBe(true);
    await settle();
    expect(signals).toHaveLength(2);

    // La respuesta de la petición cancelada llega tarde: se ignora.
    await act(async () => resolvers[0]?.(preview({ value: 111 })));
    expect(previewBox().getAttribute('data-state')).toBe('loading');
    await act(async () => resolvers[1]?.(preview({ value: 222 })));
    expect(previewBox().textContent).toMatch(/Precio ahora: USD.222\.00/);
  });

  it('al cerrar el diálogo cancela la petición pendiente', async () => {
    const signals: AbortSignal[] = [];
    api.previewAlert.mockImplementation(
      (_payload: unknown, options: { signal: AbortSignal }) =>
        new Promise<AlertPreview>(() => signals.push(options.signal)),
    );
    const { unmount } = render(<AlertFormDialog open instrument={AAPL} onClose={() => {}} />);
    type('Precio (USD)', '200');
    await settle();

    unmount();

    expect(signals[0]?.aborted).toBe(true);
  });

  it('una respuesta con error de una petición cancelada no se muestra', async () => {
    let rejectFirst!: (error: unknown) => void;
    api.previewAlert
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (rejectFirst = reject)))
      .mockImplementation(async () => preview());
    open();
    type('Precio (USD)', '200');
    await settle();

    type('Precio (USD)', '210');
    await act(async () => rejectFirst(new DOMException('cancelado', 'AbortError')));
    await settle();

    expect(previewBox().getAttribute('data-state')).toBe('ready');
  });
});

describe('dirección sugerida', () => {
  it('con el precio actual a la vista sugiere la dirección sin pisar lo que el usuario ya eligió', async () => {
    open();
    type('Precio (USD)', '200');
    await settle();
    expect(radio('Por encima').checked).toBe(true);

    // 150 está por debajo del precio actual (190.50): sugiere «Por debajo».
    type('Precio (USD)', '150');
    expect(radio('Por debajo').checked).toBe(true);
    expect(screen.getByTestId('direction-suggestion').textContent).toContain('por debajo');

    // El usuario elige a mano: la sugerencia deja de mandar.
    fireEvent.click(radio('Por encima'));
    expect(radio('Por encima').checked).toBe(true);
    type('Precio (USD)', '120');
    expect(radio('Por encima').checked).toBe(true);
    expect(screen.queryByTestId('direction-suggestion')).toBeNull();
  });

  it('vuelve a «Por encima» cuando el umbral queda por encima del precio actual', async () => {
    open();
    type('Precio (USD)', '150');
    await settle();
    expect(radio('Por debajo').checked).toBe(true);

    type('Precio (USD)', '250');

    expect(radio('Por encima').checked).toBe(true);
  });

  it('la dirección elegida llega a la vista previa y al envío', async () => {
    open();
    fireEvent.click(radio('Por debajo'));
    type('Precio (USD)', '300');
    await settle();

    expect(api.previewAlert.mock.calls.at(-1)?.[0].condition.direction).toBe('below');
  });
});

describe('tipo: cambio % del día', () => {
  it('el usuario escribe un positivo y elige «Sube» o «Baja»: el signo lo pone el formulario', async () => {
    open();
    fireEvent.change(kindSelect(), { target: { value: 'change_percent' } });

    expect(radio('Sube')).toBeTruthy();
    expect(radio('Baja')).toBeTruthy();
    fireEvent.click(radio('Baja'));
    type('Cambio del día (%)', '2,5');
    await settle();

    expect(api.previewAlert.mock.calls.at(-1)?.[0].condition).toEqual({
      kind: 'change_percent',
      direction: 'below',
      threshold: '-2.5',
    });

    fireEvent.click(radio('Sube'));
    await settle();
    expect(api.previewAlert.mock.calls.at(-1)?.[0].condition).toEqual({
      kind: 'change_percent',
      direction: 'above',
      threshold: '2.5',
    });
  });

  it('rechaza un número con signo y explica cómo expresar una caída', () => {
    open();
    fireEvent.change(kindSelect(), { target: { value: 'change_percent' } });
    type('Cambio del día (%)', '-3');
    fireEvent.blur(field('Cambio del día (%)'));

    expect(screen.getByRole('alert').textContent).toContain('«Baja»');
  });

  it('cambiar de tipo limpia el umbral y la sugerencia', () => {
    open();
    type('Precio (USD)', '200');

    fireEvent.change(kindSelect(), { target: { value: 'rsi' } });

    expect(field('Nivel del RSI (0 a 100)').value).toBe('');
  });
});

describe('tipo: RSI', () => {
  it('envía el nivel como texto y valida el rango', async () => {
    open();
    fireEvent.change(kindSelect(), { target: { value: 'rsi' } });
    type('Nivel del RSI (0 a 100)', '30');
    fireEvent.click(radio('Por debajo'));
    await settle();

    expect(api.previewAlert.mock.calls.at(-1)?.[0].condition).toEqual({
      kind: 'rsi',
      direction: 'below',
      threshold: '30',
    });
    expect(previewBox().textContent).toContain('RSI (14) diario ahora');

    type('Nivel del RSI (0 a 100)', '120');
    fireEvent.blur(field('Nivel del RSI (0 a 100)'));
    expect(screen.getByRole('alert').textContent).toContain('0 a 100');
  });
});

describe('hora del dato de la vista previa', () => {
  it('un ETF con solo velas diarias enseña la fecha de la sesión, no una hora local', async () => {
    api.previewAlert.mockImplementation(async () => preview({ at: '2026-12-04T00:00:00.000Z' }));
    open({
      instrument: {
        symbol: 'CSPX.L',
        name: 'iShares Core S&P 500 UCITS ETF',
        exchange: 'LSE',
        type: 'etf',
        currency: 'USD',
      },
    });

    type('Precio (USD)', '200');
    await settle();

    expect(previewBox().textContent).toContain('(dato de 4 dic 2026)');
    expect(previewBox().textContent).not.toMatch(/\d:\d\d/);
  });

  it('una acción enseña la hora local de la cotización', async () => {
    open();

    type('Precio (USD)', '200');
    await settle();

    expect(previewBox().textContent).toMatch(/\(dato de 2 dic 2026, \d\d:\d\d/);
  });
});

describe('tipo: media móvil', () => {
  it('no pide umbral, ofrece 20, 50, 100 y 200 sesiones y la vista previa trae precio y media', async () => {
    api.previewAlert.mockImplementation(async () => preview({ value: 190.5, reference: 185.25 }));
    open();
    fireEvent.change(kindSelect(), { target: { value: 'sma' } });

    expect(screen.queryByLabelText('Precio (USD)')).toBeNull();
    const periods = within(screen.getByLabelText('Media móvil simple de')).getAllByRole('option');
    expect(periods.map((option) => option.textContent)).toEqual([
      '20 sesiones',
      '50 sesiones',
      '100 sesiones',
      '200 sesiones',
    ]);
    fireEvent.change(screen.getByLabelText('Media móvil simple de'), { target: { value: '200' } });
    fireEvent.click(radio('Por debajo de su media'));
    await settle();

    expect(api.previewAlert.mock.calls.at(-1)?.[0].condition).toEqual({
      kind: 'sma',
      direction: 'below',
      period: 200,
    });
    expect(previewBox().textContent).toMatch(/media de 200 sesiones: USD.185\.25/);
  });
});

describe('número ambiguo', () => {
  it('«1,234» no se reinterpreta: se explica de inmediato y no se envía ni se previsualiza', async () => {
    open();

    type('Precio (USD)', '1,234');
    await settle();

    const message = screen.getByRole('alert').textContent ?? '';
    expect(message).toContain('es ambiguo');
    expect(message).toContain('puede ser 1234');
    expect(message).toContain('o 1.234');
    // Lo ambiguo no se previsualiza con ninguna de las dos lecturas.
    const thresholds = api.previewAlert.mock.calls.map((call) => call[0].condition.threshold);
    expect(thresholds).not.toContain('1.234');
    expect(thresholds).not.toContain('1234');
    fireEvent.click(submit());
    expect(api.createAlert).not.toHaveBeenCalled();
  });

  it('«1.234» (punto) es decimal y «1,234.5» lleva millares', async () => {
    open();

    type('Precio (USD)', '1.234');
    await settle();
    expect(api.previewAlert.mock.calls.at(-1)?.[0].condition.threshold).toBe('1.234');

    type('Precio (USD)', '1,234.5');
    await settle();
    expect(api.previewAlert.mock.calls.at(-1)?.[0].condition.threshold).toBe('1234.5');
  });
});

describe('guardar', () => {
  it('crea la alerta con el umbral como texto y la nota, avisa y cierra', async () => {
    const changed = vi.fn();
    window.addEventListener(ALERTS_CHANGED_EVENT, changed);
    const { onClose, onSaved } = open();
    type('Precio (USD)', '200,5');
    type('Nota (opcional)', '  vigilar  ');

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(api.createAlert).toHaveBeenCalledTimes(1);
    expect(api.createAlert.mock.calls[0]?.[0]).toEqual({
      symbol: 'AAPL',
      condition: { kind: 'price', direction: 'above', threshold: '200.5' },
      note: 'vigilar',
    });
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 99 }), 'created');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(changed).toHaveBeenCalledTimes(1);
    window.removeEventListener(ALERTS_CHANGED_EVENT, changed);
  });

  it('sin nota no envía el campo', async () => {
    open();
    type('Precio (USD)', '200');

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(api.createAlert.mock.calls[0]?.[0]).not.toHaveProperty('note');
  });

  it('un umbral vacío se explica, enfoca el campo y no envía nada', () => {
    open();

    fireEvent.click(submit());

    expect(screen.getByRole('alert').textContent).toBe('Escribe un número');
    expect(document.activeElement).toBe(field('Precio (USD)'));
    expect(api.createAlert).not.toHaveBeenCalled();
  });

  it('sin doble envío: dos clics seguidos hacen una sola petición y el botón lo indica', async () => {
    let finish!: (value: ReturnType<typeof makeAlert>) => void;
    api.createAlert.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const { onClose } = open();
    type('Precio (USD)', '200');

    fireEvent.click(submit());
    fireEvent.click(submit());
    fireEvent.submit(screen.getByRole('dialog').querySelector('form')!);

    expect(api.createAlert).toHaveBeenCalledTimes(1);
    expect(submit().textContent).toBe('Guardando…');
    expect((submit() as HTMLButtonElement).disabled).toBe(true);
    // Mientras se envía no se puede cerrar.
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finish(makeAlert(99)));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('si la API rechaza (409), muestra su mensaje y conserva todo lo escrito', async () => {
    api.createAlert.mockRejectedValueOnce(
      new ApiError(409, { statusCode: 409, message: 'Has llegado al máximo de 50 alertas.' }),
    );
    const { onClose } = open();
    fireEvent.change(kindSelect(), { target: { value: 'change_percent' } });
    fireEvent.click(radio('Baja'));
    type('Cambio del día (%)', '3');
    type('Nota (opcional)', 'mi nota');

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(screen.getByRole('alert').textContent).toBe('Has llegado al máximo de 50 alertas.');
    expect(onClose).not.toHaveBeenCalled();
    expect(kindSelect().value).toBe('change_percent');
    expect(radio('Baja').checked).toBe(true);
    expect(field('Cambio del día (%)').value).toBe('3');
    expect(field('Nota (opcional)').value).toBe('mi nota');
    expect((submit() as HTMLButtonElement).disabled).toBe(false);

    // Se puede reintentar sin volver a escribir.
    await act(async () => {
      fireEvent.click(submit());
    });
    expect(api.createAlert).toHaveBeenCalledTimes(2);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('con la API caída lo dice con un texto claro y conserva lo escrito', async () => {
    api.createAlert.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    open();
    type('Precio (USD)', '200');

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(screen.getByRole('alert').textContent).toContain('No se pudo conectar con la API');
    expect(field('Precio (USD)').value).toBe('200');
  });
});

describe('editar', () => {
  const alert = makeAlert(1, {
    condition: { kind: 'change_percent', direction: 'below', threshold: '-3.00000000' },
    note: 'antigua',
  });

  it('abre con la alerta cargada: instrumento fijo, tipo, dirección «Baja» y el número sin signo', () => {
    open({ instrument: undefined, alert });

    expect(screen.getByRole('dialog', { name: 'Editar alerta' })).toBeTruthy();
    expect(kindSelect().value).toBe('change_percent');
    expect(radio('Baja').checked).toBe(true);
    expect(field('Cambio del día (%)').value).toBe('3');
    expect(field('Nota (opcional)').value).toBe('antigua');
    expect(screen.queryByRole('combobox', { name: 'Buscar instrumentos' })).toBeNull();
    expect(submit().textContent).toBe('Guardar cambios');
  });

  it('si solo cambia la nota, no toca la condición (no la reevalúa)', async () => {
    const { onSaved } = open({ instrument: undefined, alert });
    type('Nota (opcional)', 'nueva');

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(api.updateAlert).toHaveBeenCalledExactlyOnceWith(
      1,
      { note: 'nueva' },
      expect.anything(),
    );
    expect(onSaved).toHaveBeenCalledWith(expect.anything(), 'updated');
  });

  it('si cambia el umbral, envía la nueva condición con su signo', async () => {
    open({ instrument: undefined, alert });
    type('Cambio del día (%)', '4');

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(api.updateAlert.mock.calls[0]?.[1]).toEqual({
      condition: { kind: 'change_percent', direction: 'below', threshold: '-4' },
    });
  });

  it('borrar la nota la envía como null; sin cambios, cierra sin llamar a la API', async () => {
    const { onClose } = open({ instrument: undefined, alert });
    type('Nota (opcional)', '');
    await act(async () => {
      fireEvent.click(submit());
    });
    expect(api.updateAlert.mock.calls[0]?.[1]).toEqual({ note: null });
    cleanup();

    api.updateAlert.mockClear();
    const second = open({ instrument: undefined, alert });
    await act(async () => {
      fireEvent.click(submit());
    });
    expect(api.updateAlert).not.toHaveBeenCalled();
    expect(second.onClose).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('respeta la dirección guardada aunque el valor actual sugiera otra', async () => {
    const stored = makeAlert(2, {
      condition: { kind: 'price', direction: 'below', threshold: '300' },
    });
    open({ instrument: undefined, alert: stored });
    type('Precio (USD)', '100');
    await settle();

    // El precio actual (190.50) está por encima de 100 y la sugerencia sería «Por debajo»; el
    // usuario ya tenía «Por debajo». Cambiar a 250 (por encima del precio) no la pisa.
    type('Precio (USD)', '250');
    expect(radio('Por debajo').checked).toBe(true);
  });
});

describe('elegir el instrumento (desde /alertas)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    searchInstruments.mockImplementation(async (query: string) => ({
      results:
        query === 'spx'
          ? [{ symbol: 'SPX', name: 'S&P 500', exchange: 'INDEX', type: 'index', currency: 'USD' }]
          : [AAPL],
    }));
  });

  async function search(text: string) {
    fireEvent.change(screen.getByRole('combobox', { name: 'Buscar instrumentos' }), {
      target: { value: text },
    });
    await act(() => vi.advanceTimersByTimeAsync(300));
  }

  it('ofrece el buscador, enfoca el resultado elegido en un chip y deja cambiarlo', async () => {
    open({ instrument: undefined });
    expect(screen.getByRole('dialog').textContent).not.toContain('AAPL');

    await search('aapl');
    fireEvent.click(screen.getByRole('option', { name: /AAPL/ }));

    expect(screen.queryByRole('combobox', { name: 'Buscar instrumentos' })).toBeNull();
    expect(screen.getByRole('dialog').textContent).toContain('Apple Inc.');
    // Con el instrumento elegido, la etiqueta del precio lleva su divisa.
    expect(field('Precio (USD)')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Cambiar el instrumento/ }));
    expect(screen.getByRole('combobox', { name: 'Buscar instrumentos' })).toBeTruthy();
  });

  it('no deja elegir un índice y explica qué instrumentos admiten alertas', async () => {
    open({ instrument: undefined });

    await search('spx');
    fireEvent.click(screen.getByRole('option', { name: /SPX/ }));

    expect(screen.getByRole('alert').textContent).toContain(
      'solo de acciones, ETF, divisas y criptomonedas',
    );
    expect(screen.getByRole('combobox', { name: 'Buscar instrumentos' })).toBeTruthy();
  });

  it('enviar sin instrumento lo pide y no llama a la API', async () => {
    open({ instrument: undefined });
    type('Precio', '200');

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(screen.getByRole('alert').textContent).toBe('Elige el instrumento de la alerta.');
    expect(api.createAlert).not.toHaveBeenCalled();
  });

  it('crea la alerta del instrumento elegido', async () => {
    const { onSaved } = open({ instrument: undefined });
    await search('aapl');
    fireEvent.click(screen.getByRole('option', { name: /AAPL/ }));
    type('Precio (USD)', '200');

    await act(async () => {
      fireEvent.click(submit());
    });

    expect(api.createAlert.mock.calls[0]?.[0].symbol).toBe('AAPL');
    expect(onSaved).toHaveBeenCalledTimes(1);
  });
});
