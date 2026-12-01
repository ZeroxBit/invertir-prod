// @vitest-environment jsdom
import type { InstrumentSummary } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { SearchBox } from './search-box';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router, usePathname: () => '/' }));

const searchInstruments = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  searchInstruments,
}));

const AAPL = {
  symbol: 'AAPL',
  name: 'Apple Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
  micCode: 'XNGS',
} satisfies InstrumentSummary;
const AMZN = {
  symbol: 'AMZN',
  name: 'Amazon.com Inc.',
  exchange: 'NASDAQ',
  type: 'stock',
  currency: 'USD',
  micCode: 'XNGS',
} satisfies InstrumentSummary;
const SPY = {
  symbol: 'SPY',
  name: 'SPDR S&P 500 ETF Trust',
  exchange: 'NYSE Arca',
  type: 'etf',
  currency: 'USD',
  micCode: 'ARCX',
} satisfies InstrumentSummary;
const EURUSD = {
  symbol: 'EUR/USD',
  name: 'Euro / Dólar estadounidense',
  exchange: 'Forex',
  type: 'forex',
  currency: 'USD',
} satisfies InstrumentSummary;
const BTCUSD = {
  symbol: 'BTC/USD',
  name: 'Bitcoin / Dólar estadounidense',
  exchange: 'Binance',
  type: 'crypto',
  currency: 'USD',
} satisfies InstrumentSummary;

/** Una petición a `searchInstruments` que el test resuelve cuando quiere. */
interface PendingCall {
  query: string;
  limit: number | undefined;
  signal: AbortSignal | undefined;
  resolve: (results: InstrumentSummary[]) => void;
  reject: (error: unknown) => void;
}

let calls: PendingCall[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  router.push.mockReset();
  searchInstruments.mockReset();
  searchInstruments.mockImplementation(
    (query: string, options: { limit?: number; signal?: AbortSignal } = {}) =>
      new Promise((resolve, reject) => {
        calls.push({
          query,
          limit: options.limit,
          signal: options.signal,
          resolve: (results) => resolve({ results }),
          reject,
        });
      }),
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function input(): HTMLInputElement {
  return screen.getByRole('combobox', { name: 'Buscar instrumentos' }) as HTMLInputElement;
}

function type(text: string) {
  fireEvent.change(input(), { target: { value: text } });
}

function press(key: string, init: KeyboardEventInit = {}) {
  return fireEvent.keyDown(input(), { key, ...init });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function respond(call: PendingCall | undefined, results: InstrumentSummary[]) {
  await act(async () => {
    call?.resolve(results);
    await Promise.resolve();
  });
}

async function fail(call: PendingCall | undefined, error: unknown) {
  await act(async () => {
    call?.reject(error);
    await Promise.resolve();
  });
}

/** Escribe, espera al debounce y responde a la petición con `results`. */
async function search(text: string, results: InstrumentSummary[]) {
  type(text);
  await advance(200);
  await respond(calls.at(-1), results);
}

function options(): HTMLElement[] {
  return screen.queryAllByRole('option');
}

function optionNames(): string[] {
  return options().map((option) => option.getAttribute('aria-label') ?? '');
}

function selected(): string | undefined {
  return options().find((option) => option.getAttribute('aria-selected') === 'true')?.id;
}

describe('SearchBox: atributos ARIA', () => {
  it('es un combobox con etiqueta, autocompletado de lista y la lista cerrada', () => {
    render(<SearchBox />);

    const field = input();
    expect(field.getAttribute('aria-autocomplete')).toBe('list');
    expect(field.getAttribute('aria-expanded')).toBe('false');
    expect(field.hasAttribute('aria-activedescendant')).toBe(false);
    expect(field.getAttribute('autocomplete')).toBe('off');

    const listbox = document.getElementById(field.getAttribute('aria-controls') ?? '');
    expect(listbox?.getAttribute('role')).toBe('listbox');
    expect(screen.getByRole('search', { name: 'Búsqueda de instrumentos' })).toBeTruthy();
  });

  it('abre un listbox con una opción por resultado y aria-selected en todas', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN, SPY]);

    const field = input();
    expect(field.getAttribute('aria-expanded')).toBe('true');
    const listbox = screen.getByRole('listbox', { name: 'Resultados de búsqueda' });
    expect(field.getAttribute('aria-controls')).toBe(listbox.id);
    expect(within(listbox).getAllByRole('option')).toHaveLength(3);
    for (const option of options()) expect(option.getAttribute('aria-selected')).toBe('false');
  });

  it('describe cada opción con símbolo, nombre, bolsa y tipo', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, EURUSD]);

    expect(optionNames()).toEqual([
      'AAPL, Apple Inc., NASDAQ, Acción',
      'EUR/USD, Euro / Dólar estadounidense, Forex, Divisa',
    ]);
  });

  it('apunta aria-activedescendant a la opción seleccionada', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN]);

    press('ArrowDown');
    const first = options()[0];
    expect(input().getAttribute('aria-activedescendant')).toBe(first?.id);
    expect(first?.getAttribute('aria-selected')).toBe('true');

    press('ArrowDown');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1]?.id);
    expect(first?.getAttribute('aria-selected')).toBe('false');
  });

  it('anuncia el número de resultados en una región aria-live discreta', async () => {
    render(<SearchBox />);
    const live = screen.getByRole('status');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.className).toContain('sr-only');
    expect(live.textContent).toBe('');

    await search('a', [AAPL, AMZN]);
    expect(live.textContent).toBe('2 resultados');

    await search('ap', [AAPL]);
    expect(live.textContent).toBe('1 resultado');

    await search('zz', []);
    expect(live.textContent).toBe('Sin resultados');
  });

  it('limita la consulta a lo que admite la API', () => {
    render(<SearchBox />);

    expect(input().maxLength).toBe(50);
  });
});

describe('SearchBox: peticiones', () => {
  it('espera 200 ms desde la última tecla (debounce)', async () => {
    render(<SearchBox />);

    type('a');
    await advance(199);
    expect(searchInstruments).not.toHaveBeenCalled();
    await advance(1);
    expect(searchInstruments).toHaveBeenCalledTimes(1);
  });

  it('reinicia la espera con cada tecla y pide solo la última consulta', async () => {
    render(<SearchBox />);

    type('a');
    await advance(150);
    type('ap');
    await advance(150);
    type('app');
    await advance(199);
    expect(searchInstruments).not.toHaveBeenCalled();
    await advance(1);

    expect(searchInstruments).toHaveBeenCalledTimes(1);
    expect(calls[0]?.query).toBe('app');
  });

  it('pide hasta 8 resultados con una señal de cancelación', async () => {
    render(<SearchBox />);

    type('aapl');
    await advance(200);

    expect(searchInstruments).toHaveBeenCalledWith('aapl', {
      limit: 8,
      signal: expect.any(AbortSignal),
    });
  });

  it('pide con un solo carácter, recortando los espacios', async () => {
    render(<SearchBox />);

    type('  a ');
    await advance(200);

    expect(calls.map((call) => call.query)).toEqual(['a']);
  });

  it('no pide nada con el campo vacío o solo con espacios', async () => {
    render(<SearchBox />);

    type('   ');
    await advance(500);
    expect(searchInstruments).not.toHaveBeenCalled();

    await search('a', [AAPL]);
    type('');
    await advance(500);
    expect(searchInstruments).toHaveBeenCalledTimes(1);
    expect(options()).toHaveLength(0);
    expect(input().getAttribute('aria-expanded')).toBe('false');
  });

  it('no repite la petición si solo cambia un espacio al final', async () => {
    render(<SearchBox />);
    await search('apple', [AAPL]);

    type('apple ');
    await advance(500);

    expect(searchInstruments).toHaveBeenCalledTimes(1);
    expect(options()).toHaveLength(1);
  });

  it('cancela la petición anterior cuando se teclea otra consulta', async () => {
    render(<SearchBox />);

    type('a');
    await advance(200);
    const first = calls[0];
    expect(first?.signal?.aborted).toBe(false);

    type('ap');
    expect(first?.signal?.aborted).toBe(true);
    await advance(200);

    const second = calls[1];
    expect(second?.query).toBe('ap');
    expect(second?.signal?.aborted).toBe(false);
  });

  it('gana la última consulta aunque la anterior responda tarde', async () => {
    render(<SearchBox />);

    type('a');
    await advance(200);
    const first = calls[0];
    type('ap');
    await advance(200);
    const second = calls[1];

    await respond(second, [AAPL]);
    expect(optionNames()).toEqual(['AAPL, Apple Inc., NASDAQ, Acción']);

    // La respuesta de la petición cancelada llega después y no debe pisar a la vigente.
    await respond(first, [AMZN, SPY]);
    expect(optionNames()).toEqual(['AAPL, Apple Inc., NASDAQ, Acción']);
  });

  it('descarta la respuesta tardía de la anterior aunque aún no haya llegado la vigente', async () => {
    render(<SearchBox />);

    type('a');
    await advance(200);
    const first = calls[0];
    type('ap');
    await advance(200);

    await respond(first, [AMZN]);
    expect(options()).toHaveLength(0);

    await respond(calls[1], [AAPL]);
    expect(optionNames()).toEqual(['AAPL, Apple Inc., NASDAQ, Acción']);
  });

  it('aborta la petición en vuelo al vaciar el campo', async () => {
    render(<SearchBox />);

    type('a');
    await advance(200);
    type('');

    expect(calls[0]?.signal?.aborted).toBe(true);
  });

  it('aborta la petición en vuelo al desmontarse', async () => {
    const { unmount } = render(<SearchBox />);

    type('a');
    await advance(200);
    unmount();

    expect(calls[0]?.signal?.aborted).toBe(true);
  });
});

describe('SearchBox: resultados', () => {
  it('muestra símbolo en negrita, nombre, bolsa e insignia del tipo', async () => {
    render(<SearchBox />);
    // La consulta no coincide con nada: así el texto no se parte con <mark>.
    await search('x', [AAPL, SPY, EURUSD, BTCUSD]);

    const [aapl, spy, eurusd, btcusd] = options();
    expect(within(aapl!).getByText('AAPL').className).toContain('font-bold');
    expect(within(aapl!).getByText('Apple Inc.')).toBeTruthy();
    expect(within(aapl!).getByText('NASDAQ')).toBeTruthy();
    expect(within(aapl!).getByText('Acción')).toBeTruthy();
    expect(within(spy!).getByText('ETF')).toBeTruthy();
    expect(within(eurusd!).getByText('Divisa')).toBeTruthy();
    expect(within(btcusd!).getByText('Cripto')).toBeTruthy();
  });

  it('trunca el nombre largo en lugar de romper la fila', async () => {
    render(<SearchBox />);
    await search('x', [AAPL]);

    expect(within(options()[0]!).getByText('Apple Inc.').className).toContain('truncate');
  });

  it('resalta la parte que coincide en el símbolo y en el nombre', async () => {
    render(<SearchBox />);
    await search('ap', [AAPL, AMZN]);

    const marks = options()[0]!.querySelectorAll('mark');
    expect(Array.from(marks).map((mark) => mark.textContent)).toEqual(['AP', 'Ap']);
    expect(options()[1]!.querySelectorAll('mark')).toHaveLength(0);
  });

  it('resalta sin distinguir acentos ni mayúsculas', async () => {
    render(<SearchBox />);
    await search('DOLAR', [EURUSD]);

    const marks = options()[0]!.querySelectorAll('mark');
    expect(Array.from(marks).map((mark) => mark.textContent)).toEqual(['Dólar']);
  });
});

describe('SearchBox: estados', () => {
  it('muestra "Buscando…" solo si la petición tarda más de 300 ms', async () => {
    render(<SearchBox />);

    type('aapl');
    await advance(200);
    await advance(299);
    expect(screen.queryByText('Buscando…')).toBeNull();

    await advance(1);
    expect(screen.getByText('Buscando…')).toBeTruthy();

    await respond(calls[0], [AAPL]);
    expect(screen.queryByText('Buscando…')).toBeNull();
    expect(options()).toHaveLength(1);
  });

  it('no parpadea "Buscando…" si la respuesta llega a tiempo', async () => {
    render(<SearchBox />);

    type('aapl');
    await advance(200);
    await advance(100);
    await respond(calls[0], [AAPL]);
    await advance(1000);

    expect(screen.queryByText('Buscando…')).toBeNull();
  });

  it('atenúa los resultados anteriores mientras la nueva búsqueda es lenta', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN]);

    type('am');
    await advance(200);
    await advance(300);

    expect(screen.getByText('Buscando…')).toBeTruthy();
    const listbox = screen.getByRole('listbox');
    expect(listbox.getAttribute('aria-busy')).toBe('true');
    expect(listbox.className).toContain('opacity-50');
  });

  it('muestra "Sin resultados para «…»" cuando no hay coincidencias', async () => {
    render(<SearchBox />);
    await search('zzz', []);

    expect(screen.getByText('Sin resultados para «zzz»')).toBeTruthy();
    expect(options()).toHaveLength(0);
    expect(input().getAttribute('aria-expanded')).toBe('false');
  });

  it('muestra el error sin romper el campo y se recupera al seguir escribiendo', async () => {
    render(<SearchBox />);

    type('aapl');
    await advance(200);
    await fail(calls[0], new ApiError(0, null, { kind: 'network' }));

    expect(screen.getByRole('alert').textContent).toBe('No se pudo buscar. Inténtalo de nuevo.');
    expect(input()).toBeTruthy();
    expect(input().getAttribute('aria-expanded')).toBe('false');

    type('aapl2');
    await advance(200);
    await respond(calls[1], [AAPL]);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(options()).toHaveLength(1);
  });

  it('trata como error cualquier fallo que no sea una cancelación', async () => {
    render(<SearchBox />);

    type('aapl');
    await advance(200);
    await fail(calls[0], new Error('boom'));

    expect(screen.getByRole('alert')).toBeTruthy();
  });

  it('no muestra error si el fallo es una cancelación', async () => {
    render(<SearchBox />);

    type('aapl');
    await advance(200);
    await fail(calls[0], new DOMException('Aborted', 'AbortError'));

    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('SearchBox: teclado', () => {
  it('↓ y ↑ mueven la selección con vuelta al final y al principio', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN, SPY]);
    const [first, second, third] = options();

    expect(selected()).toBeUndefined();
    press('ArrowDown');
    expect(selected()).toBe(first?.id);
    press('ArrowDown');
    expect(selected()).toBe(second?.id);
    press('ArrowDown');
    expect(selected()).toBe(third?.id);
    press('ArrowDown');
    expect(selected()).toBe(first?.id);

    press('ArrowUp');
    expect(selected()).toBe(third?.id);
    press('ArrowUp');
    expect(selected()).toBe(second?.id);
  });

  it('↑ sin selección va al último resultado', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN, SPY]);

    press('ArrowUp');

    expect(selected()).toBe(options()[2]?.id);
  });

  it('↑ y ↓ no mueven el cursor del campo cuando hay lista', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN]);

    expect(press('ArrowDown')).toBe(false);
    expect(press('ArrowUp')).toBe(false);
  });

  it('↑ y ↓ no hacen nada (ni se bloquean) sin resultados', async () => {
    render(<SearchBox />);
    await search('zzz', []);

    expect(press('ArrowDown')).toBe(true);
    expect(selected()).toBeUndefined();
  });

  it('la selección vuelve a "ninguna" cuando llegan resultados nuevos', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN]);
    press('ArrowDown');
    expect(selected()).toBeDefined();

    await search('am', [AMZN]);

    expect(selected()).toBeUndefined();
    expect(input().hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('Enter abre la opción seleccionada y limpia el campo', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN, SPY]);

    press('ArrowDown');
    press('ArrowDown');
    press('Enter');

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/instrumento/AMZN');
    expect(input().value).toBe('');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(options()).toHaveLength(0);
  });

  it('Enter sin selección abre el primer resultado', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN]);

    press('Enter');

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/instrumento/AAPL');
  });

  it('Enter con un par de divisas codifica la barra en la ruta', async () => {
    render(<SearchBox />);
    await search('eur', [EURUSD]);

    press('Enter');

    expect(router.push).toHaveBeenCalledWith('/instrumento/EUR_USD');
  });

  it('Enter con el campo vacío no hace nada', () => {
    render(<SearchBox />);

    press('Enter');

    expect(router.push).not.toHaveBeenCalled();
    expect(searchInstruments).not.toHaveBeenCalled();
  });

  it('Enter antes de que acabe el debounce pide ya y abre el primero al llegar', async () => {
    render(<SearchBox />);

    type('aapl');
    press('Enter');
    // No espera a los 200 ms: la petición sale en el acto.
    expect(searchInstruments).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();

    await respond(calls[0], [AAPL, AMZN]);

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/instrumento/AAPL');
    expect(input().value).toBe('');
  });

  it('Enter no abre un resultado anterior que ya no corresponde a lo escrito', async () => {
    render(<SearchBox />);
    await search('a', [AMZN, AAPL]);

    type('aap');
    press('Enter');
    expect(router.push).not.toHaveBeenCalled();
    expect(calls.at(-1)?.query).toBe('aap');

    await respond(calls.at(-1), [AAPL]);

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/instrumento/AAPL');
  });

  it('Enter durante una petición en curso no lanza otra', async () => {
    render(<SearchBox />);

    type('aapl');
    await advance(200);
    press('Enter');

    expect(searchInstruments).toHaveBeenCalledTimes(1);
    await respond(calls[0], [AAPL]);
    expect(router.push).toHaveBeenCalledWith('/instrumento/AAPL');
  });

  it('Enter pendiente sin resultados no navega', async () => {
    render(<SearchBox />);

    type('zzz');
    press('Enter');
    await respond(calls[0], []);

    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByText('Sin resultados para «zzz»')).toBeTruthy();
  });

  it('seguir escribiendo anula el Enter pendiente', async () => {
    render(<SearchBox />);

    type('aap');
    press('Enter');
    type('aapl');
    await advance(200);
    await respond(calls[0], [AMZN]);
    await respond(calls[1], [AAPL]);

    expect(router.push).not.toHaveBeenCalled();
  });

  it('Enter tras un error vuelve a pedir y abre el primero', async () => {
    render(<SearchBox />);
    type('aapl');
    await advance(200);
    await fail(calls[0], new ApiError(0, null, { kind: 'network' }));

    press('Enter');
    expect(calls).toHaveLength(2);
    await respond(calls[1], [AAPL]);

    expect(router.push).toHaveBeenCalledWith('/instrumento/AAPL');
  });

  it('Escape cierra la lista y, una segunda vez, limpia el campo', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN]);
    press('ArrowDown');

    press('Escape');
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(input().hasAttribute('aria-activedescendant')).toBe(false);
    expect(input().value).toBe('a');
    expect(options()).toHaveLength(0);

    press('Escape');
    expect(input().value).toBe('');
  });

  it('Escape cierra la lista aunque la búsqueda aún no haya respondido', async () => {
    render(<SearchBox />);

    type('aapl');
    press('Escape');
    expect(input().value).toBe('aapl');

    press('Escape');
    expect(input().value).toBe('');
    await advance(500);
    expect(searchInstruments).not.toHaveBeenCalled();
  });

  it('Escape no se propaga mientras cierra la lista o limpia, y sí cuando no hay nada que hacer', async () => {
    const onKeyDown = vi.fn();
    render(
      <div onKeyDown={onKeyDown}>
        <SearchBox />
      </div>,
    );
    await search('a', [AAPL]);

    press('Escape');
    press('Escape');
    expect(onKeyDown).not.toHaveBeenCalled();

    press('Escape');
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it('Escape anula una búsqueda pendiente de Enter', async () => {
    render(<SearchBox />);
    type('aapl');
    press('Enter');

    press('Escape');
    await respond(calls[0], [AAPL]);

    expect(router.push).not.toHaveBeenCalled();
  });

  it('Tab cierra la lista sin impedir que el foco avance', async () => {
    render(<SearchBox />);
    await search('a', [AAPL]);
    press('ArrowDown');

    const notPrevented = press('Tab');

    expect(notPrevented).toBe(true);
    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(input().value).toBe('a');
  });

  it('ignora las teclas mientras se compone con un IME', async () => {
    render(<SearchBox />);
    await search('a', [AAPL]);

    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true });

    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('SearchBox: ratón', () => {
  it('abre el resultado al hacer clic y limpia el campo', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN]);

    fireEvent.click(options()[1]!);

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/instrumento/AMZN');
    expect(input().value).toBe('');
    expect(options()).toHaveLength(0);
  });

  it('pulsar en la lista no le quita el foco al campo', async () => {
    render(<SearchBox />);
    await search('a', [AAPL]);

    const notPrevented = fireEvent.mouseDown(options()[0]!);

    expect(notPrevented).toBe(false);
  });

  it('un clic fuera cierra la lista', async () => {
    render(
      <div>
        <SearchBox />
        <p>Fuera</p>
      </div>,
    );
    await search('a', [AAPL]);
    expect(input().getAttribute('aria-expanded')).toBe('true');

    fireEvent.pointerDown(screen.getByText('Fuera'));

    expect(input().getAttribute('aria-expanded')).toBe('false');
    expect(options()).toHaveLength(0);
  });

  it('un clic dentro del buscador no cierra la lista', async () => {
    render(<SearchBox />);
    await search('a', [AAPL]);

    fireEvent.pointerDown(options()[0]!);

    expect(input().getAttribute('aria-expanded')).toBe('true');
  });

  it('perder el foco cierra la lista y recuperarlo la vuelve a abrir', async () => {
    render(<SearchBox />);
    await search('a', [AAPL]);
    act(() => input().focus());

    act(() => input().blur());
    expect(input().getAttribute('aria-expanded')).toBe('false');

    act(() => input().focus());
    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(options()).toHaveLength(1);
  });

  it('↓ reabre la lista cerrada con Escape y selecciona el primero', async () => {
    render(<SearchBox />);
    await search('a', [AAPL, AMZN]);
    press('Escape');

    press('ArrowDown');

    expect(input().getAttribute('aria-expanded')).toBe('true');
    expect(selected()).toBe(options()[0]?.id);
  });

  it('avisa al padre tras navegar', async () => {
    const onNavigate = vi.fn();
    render(<SearchBox onNavigate={onNavigate} />);
    await search('a', [AAPL]);

    press('Enter');

    expect(onNavigate).toHaveBeenCalledTimes(1);
  });
});

describe('SearchBox: atajos de teclado', () => {
  it('"/" enfoca el buscador desde cualquier sitio sin escribir la barra', () => {
    render(<SearchBox />);
    expect(document.activeElement).not.toBe(input());

    const notPrevented = fireEvent.keyDown(document.body, { key: '/' });

    expect(notPrevented).toBe(false);
    expect(document.activeElement).toBe(input());
  });

  it('Ctrl+K y ⌘+K enfocan el buscador', () => {
    render(<SearchBox />);

    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });
    expect(document.activeElement).toBe(input());

    act(() => input().blur());
    fireEvent.keyDown(document.body, { key: 'k', metaKey: true });
    expect(document.activeElement).toBe(input());
  });

  it('selecciona el texto que hubiera para poder reemplazarlo al teclear', () => {
    render(<SearchBox />);
    type('apple');
    const select = vi.spyOn(input(), 'select');

    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true });

    expect(select).toHaveBeenCalled();
  });

  it('"/" se ignora cuando el foco está en otro campo donde se escribe', () => {
    render(
      <div>
        <SearchBox />
        <input aria-label="Otro campo" />
        <textarea aria-label="Notas" />
      </div>,
    );

    for (const name of ['Otro campo', 'Notas']) {
      const field = screen.getByLabelText(name);
      act(() => field.focus());
      const notPrevented = fireEvent.keyDown(field, { key: '/' });

      expect(notPrevented).toBe(true);
      expect(document.activeElement).toBe(field);
    }
  });

  it('"/" se ignora dentro del propio buscador (se puede teclear EUR/USD)', () => {
    render(<SearchBox />);
    act(() => input().focus());

    const notPrevented = press('/');

    expect(notPrevented).toBe(true);
    expect(document.activeElement).toBe(input());
  });

  it('"/" se ignora en un elemento editable', () => {
    render(
      <div>
        <SearchBox />
        <div contentEditable suppressContentEditableWarning data-testid="editor" />
      </div>,
    );
    const editor = screen.getByTestId('editor');

    const notPrevented = fireEvent.keyDown(editor, { key: '/' });

    expect(notPrevented).toBe(true);
    expect(document.activeElement).not.toBe(input());
  });

  it('"/" funciona con el foco en un botón o una casilla', () => {
    render(
      <div>
        <SearchBox />
        <button type="button">Botón</button>
        <input type="checkbox" aria-label="Casilla" />
      </div>,
    );

    for (const target of [
      screen.getByRole('button', { name: 'Botón' }),
      screen.getByRole('checkbox'),
    ]) {
      act(() => target.focus());
      fireEvent.keyDown(target, { key: '/' });
      expect(document.activeElement).toBe(input());
    }
  });

  it('Ctrl+K funciona aunque el foco esté en otro campo', () => {
    render(
      <div>
        <SearchBox />
        <input aria-label="Otro campo" />
      </div>,
    );
    const other = screen.getByLabelText('Otro campo');
    act(() => other.focus());

    const notPrevented = fireEvent.keyDown(other, { key: 'k', ctrlKey: true });

    expect(notPrevented).toBe(false);
    expect(document.activeElement).toBe(input());
  });

  it('no reacciona a "/" con modificadores ni a otras teclas', () => {
    render(<SearchBox />);

    fireEvent.keyDown(document.body, { key: '/', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: '/', metaKey: true });
    fireEvent.keyDown(document.body, { key: 'k' });
    fireEvent.keyDown(document.body, { key: 'a' });

    expect(document.activeElement).not.toBe(input());
  });

  it('respeta un evento que ya se canceló', () => {
    render(<SearchBox />);
    const handler = (event: Event) => event.preventDefault();
    document.body.addEventListener('keydown', handler);

    fireEvent.keyDown(document.body, { key: '/' });
    document.body.removeEventListener('keydown', handler);

    expect(document.activeElement).not.toBe(input());
  });

  it('no registra atajos con shortcuts={false} y retira el oyente al desmontarse', () => {
    const { unmount } = render(<SearchBox shortcuts={false} />);
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).not.toBe(input());
    unmount();

    const second = render(<SearchBox />);
    const field = input();
    second.unmount();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).not.toBe(field);
  });

  it('avisa con onShortcutBlocked si el campo no puede recibir el foco (oculto)', () => {
    const onShortcutBlocked = vi.fn();
    render(<SearchBox onShortcutBlocked={onShortcutBlocked} />);
    // En un navegador, `focus()` no hace nada en un elemento con display: none.
    vi.spyOn(input(), 'focus').mockImplementation(() => {});

    fireEvent.keyDown(document.body, { key: '/' });

    expect(onShortcutBlocked).toHaveBeenCalledTimes(1);
  });

  it('no avisa con onShortcutBlocked cuando el foco llega al campo', () => {
    const onShortcutBlocked = vi.fn();
    render(<SearchBox onShortcutBlocked={onShortcutBlocked} />);

    fireEvent.keyDown(document.body, { key: '/' });

    expect(onShortcutBlocked).not.toHaveBeenCalled();
  });

  it('muestra la pista del atajo en un kbd hasta que se enfoca o se escribe', () => {
    render(<SearchBox />);
    const hint = document.querySelector('kbd');

    expect(hint?.textContent).toBe('/');
    expect(hint?.getAttribute('aria-hidden')).toBe('true');
    expect(input().getAttribute('aria-keyshortcuts')).toBe('/ Control+K Meta+K');

    type('a');
    expect(document.querySelector('kbd')).toBeNull();
  });
});

describe('SearchBox: variante de panel', () => {
  it('enfoca el campo al montarse con autoFocus', () => {
    render(<SearchBox variant="panel" autoFocus />);

    expect(document.activeElement).toBe(input());
  });

  it('no enfoca el campo sin autoFocus', () => {
    render(<SearchBox variant="panel" />);

    expect(document.activeElement).not.toBe(input());
  });

  it('no lleva pista de atajo ni atajos y ocupa todo el ancho', () => {
    render(<SearchBox variant="panel" />);

    expect(document.querySelector('kbd')).toBeNull();
    expect(input().hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(screen.getByRole('search').className).toContain('w-full');
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).not.toBe(input());
  });

  it('usa letra de 16 px (text-base) para que iOS no haga zoom al enfocar', () => {
    render(<SearchBox variant="panel" />);

    expect(input().className).toContain('text-base');
  });
});
