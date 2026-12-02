// @vitest-environment jsdom
import type { CandlesResponse, Timeframe } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getCandles } from '@/lib/api';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, makeQuote } from '@/lib/realtime/test-utils';
import { FALLBACK_THEME, type ChartTheme } from './lib/colors';
import { makeCandle, utc } from './lib/test-helpers';
import { PREFERENCES_KEY } from './lib/preferences';
import { lastChart, mock, resetCharts } from './lightweight-charts-mock';
import { PriceChart, REFRESH_INTERVAL_MS, type PriceChartProps } from './price-chart';

vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock);

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getCandles: vi.fn(),
}));

const theme = vi.hoisted(() => ({ current: 'light' }));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: theme.current }) }));

const themes: Record<string, ChartTheme> = {
  light: { ...FALLBACK_THEME, text: '#111111' },
  dark: { ...FALLBACK_THEME, text: '#eeeeee' },
};
vi.mock('./lib/colors', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/colors')>()),
  readChartTheme: vi.fn(() => themes[theme.current]),
}));

const BASE: PriceChartProps = {
  symbol: 'AAPL',
  intraday: true,
  tracked: true,
  currency: 'USD',
  type: 'stock',
};

/** Velas diarias: la última es la sesión del 1 de diciembre de 2026. */
const DAILY = [
  makeCandle(utc(2026, 11, 27), { open: 99, high: 101, low: 98, close: 100, volume: 900 }),
  makeCandle(utc(2026, 11, 30), { open: 100, high: 102, low: 99, close: 101, volume: 1000 }),
  makeCandle(utc(2026, 12, 1), { open: 101, high: 103, low: 100, close: 102, volume: 1100 }),
];

const respond = (candles = DAILY, interval: Timeframe = '1d'): CandlesResponse => ({
  symbol: 'AAPL',
  interval,
  candles,
});

const candlesMock = vi.mocked(getCandles);

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Deja resolverse las promesas pendientes (la petición y el `setState` que sigue). */
const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });

async function renderChart(props: Partial<PriceChartProps> = {}) {
  const view = render(<PriceChart {...BASE} {...props} />);
  await flush();
  return view;
}

const group = (name: string) => within(screen.getByRole('group', { name }));
const pressed = (scope: ReturnType<typeof group>) =>
  scope
    .getAllByRole('button')
    .filter((button) => button.getAttribute('aria-pressed') === 'true')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);

/** Opciones de la petición `n` (0 es la primera) a `getCandles`. */
const request = (n: number) => candlesMock.mock.calls[n]?.[1];
const signalOf = (n: number) => candlesMock.mock.calls[n]?.[2]?.signal;

let socket: FakeSocket;

beforeEach(() => {
  resetCharts();
  theme.current = 'light';
  localStorage.clear();
  candlesMock.mockReset();
  candlesMock.mockImplementation(async () => respond());
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('controles', () => {
  it('muestra los tipos, los intervalos y los rangos del encargo', async () => {
    await renderChart();

    expect(
      group('Tipo de gráfico')
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Velas', 'Barras', 'Línea', 'Área', 'Heikin-Ashi']);
    expect(
      group('Intervalo de las velas')
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1S', '1M']);
    expect(
      group('Rango de tiempo')
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['1D', '5D', '1M', '3M', '6M', 'YTD', '1A', '5A', 'Máx']);
  });

  it('los intervalos tienen nombre accesible completo (1m es un minuto y 1M un mes)', async () => {
    await renderChart();
    const intervals = group('Intervalo de las velas');

    expect(intervals.getByRole('button', { name: '1 minuto' }).textContent).toBe('1m');
    expect(intervals.getByRole('button', { name: '1 mes' }).textContent).toBe('1M');
    expect(intervals.getByRole('button', { name: '1 semana' }).textContent).toBe('1S');
  });

  it('marca con aria-pressed lo elegido: velas, 1D y el rango 1A por defecto', async () => {
    await renderChart();

    expect(pressed(group('Tipo de gráfico'))).toEqual(['Velas']);
    expect(pressed(group('Intervalo de las velas'))).toEqual(['1 día']);
    expect(pressed(group('Rango de tiempo'))).toEqual(['1 año']);
  });

  it('la versión compacta solo tiene los rangos 1D, 1M, 1A y 5A', async () => {
    await renderChart({ compact: true });

    expect(screen.queryByRole('group', { name: 'Tipo de gráfico' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Intervalo de las velas' })).toBeNull();
    expect(
      group('Rango de tiempo')
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['1D', '1M', '1A', '5A']);
  });

  it('respeta defaultRange', async () => {
    await renderChart({ defaultRange: '5A' });

    expect(pressed(group('Rango de tiempo'))).toEqual(['5 años']);
    expect(pressed(group('Intervalo de las velas'))).toEqual(['1 semana']);
    expect(request(0)).toMatchObject({ interval: '1w' });
  });
});

describe('sin intradía', () => {
  it('deshabilita los intervalos de minutos y horas con una explicación accesible', async () => {
    await renderChart({ symbol: 'CSPX.L', intraday: false, currency: 'GBX' });
    const intervals = group('Intervalo de las velas');

    for (const name of ['1 minuto', '5 minutos', '15 minutos', '30 minutos', '1 hora', '4 horas']) {
      const button = intervals.getByRole('button', { name }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
      expect(button.getAttribute('title')).toBe('Solo hay datos diarios para este instrumento');
      const hint = document.getElementById(button.getAttribute('aria-describedby') ?? '');
      expect(hint?.textContent).toBe('Solo hay datos diarios para este instrumento');
    }
    for (const name of ['1 día', '1 semana', '1 mes']) {
      expect((intervals.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('con intradía no hay nota ni botones deshabilitados', async () => {
    await renderChart();

    expect(screen.queryByText('Solo hay datos diarios para este instrumento')).toBeNull();
    const buttons = group('Intervalo de las velas').getAllByRole('button') as HTMLButtonElement[];
    expect(buttons.some((button) => button.disabled)).toBe(false);
  });

  it('un clic en uno deshabilitado no pide nada', async () => {
    await renderChart({ intraday: false });
    const calls = candlesMock.mock.calls.length;

    fireEvent.click(group('Intervalo de las velas').getByRole('button', { name: '5 minutos' }));
    await flush();

    expect(candlesMock.mock.calls).toHaveLength(calls);
  });

  it('1D, 5D y 1M piden velas diarias', async () => {
    await renderChart({ intraday: false });
    const ranges = group('Rango de tiempo');

    for (const name of ['1 día', '5 días', '1 mes']) {
      fireEvent.click(ranges.getByRole('button', { name }));
      await flush();
      expect(request(candlesMock.mock.calls.length - 1)).toMatchObject({ interval: '1d' });
    }
  });

  it('ignora un intervalo intradía guardado en las preferencias', async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ interval: '5m' }));
    await renderChart({ intraday: false });

    expect(request(0)).toMatchObject({ interval: '1d' });
  });
});

describe('sin seguimiento', () => {
  it('explica que no hay datos y no crea el gráfico ni pide nada ni se suscribe', async () => {
    await renderChart({ tracked: false });

    expect(
      screen.getByText('Este instrumento no está en seguimiento: no hay cotizaciones ni velas'),
    ).toBeTruthy();
    expect(mock.createChart).not.toHaveBeenCalled();
    expect(candlesMock).not.toHaveBeenCalled();
    expect(socket.sent).toHaveLength(0);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('estados', () => {
  it('muestra un marcador de carga mientras llegan las velas y lo quita después', async () => {
    const pending = deferred<CandlesResponse>();
    candlesMock.mockImplementation(() => pending.promise);
    await renderChart();

    // (Hay otras regiones `status` ocultas: los avisos del menú y de los chips de indicadores.)
    const busy = document.querySelector('[role="status"][aria-busy="true"]');
    expect(busy?.textContent).toContain('Cargando el gráfico');

    pending.resolve(respond());
    await flush();

    expect(document.querySelector('[role="status"][aria-busy="true"]')).toBeNull();
  });

  it('con una respuesta vacía dice que no hay datos', async () => {
    candlesMock.mockImplementation(async () => respond([]));
    await renderChart();

    expect(screen.getByText('No hay datos de este instrumento')).toBeTruthy();
  });

  it('si falla la petición muestra el error y un botón para reintentar', async () => {
    candlesMock.mockRejectedValueOnce(
      new ApiError(0, null, { kind: 'network', message: 'No se pudo conectar con la API' }),
    );
    await renderChart();

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('No se pudieron cargar los datos del gráfico');
    expect(alert.textContent).toContain('No se pudo conectar con la API');

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    await flush();

    expect(candlesMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(lastChart().live('Candlestick')[0]?.data).toHaveLength(3);
  });

  it('un error que no es de la API también se explica en español', async () => {
    candlesMock.mockRejectedValueOnce(new Error('boom'));
    await renderChart();

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar');
    expect(screen.getByRole('alert').textContent).not.toContain('boom');
  });

  it('si el rango no tiene velas (1D en fin de semana) pide las últimas de una sesión', async () => {
    await renderChart();
    candlesMock.mockClear();
    candlesMock
      .mockResolvedValueOnce(respond([], '5m'))
      .mockResolvedValueOnce(respond(DAILY, '5m'));

    fireEvent.click(group('Rango de tiempo').getByRole('button', { name: '1 día' }));
    await flush();

    expect(candlesMock).toHaveBeenCalledTimes(2);
    expect(request(0)).toMatchObject({ interval: '5m', from: expect.any(String), limit: 5000 });
    expect(request(1)).toEqual({ interval: '5m', limit: 80 });
    expect(screen.queryByText('No hay datos de este instrumento')).toBeNull();
    expect(lastChart().live('Candlestick')[0]?.data).toHaveLength(3);
  });
});

describe('peticiones', () => {
  it('pide las velas del rango por defecto: 1A con velas diarias y from a las 00:00 UTC', async () => {
    await renderChart();

    expect(candlesMock).toHaveBeenCalledTimes(1);
    expect(candlesMock.mock.calls[0]?.[0]).toBe('AAPL');
    expect(request(0)).toEqual({
      interval: '1d',
      from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/),
      limit: 5000,
    });
  });

  it('dibuja las velas recibidas, con el panel de volumen', async () => {
    await renderChart();

    const chart = lastChart();
    expect(chart.live('Candlestick')[0]?.data).toHaveLength(3);
    expect(chart.live('Histogram')[0]?.data).toHaveLength(3);
  });

  it('elegir un intervalo que encaja mantiene el rango; si no encaja, pide las últimas 500', async () => {
    await renderChart();
    const intervals = group('Intervalo de las velas');

    fireEvent.click(intervals.getByRole('button', { name: '1 semana' }));
    await flush();
    expect(request(1)).toMatchObject({ interval: '1w', from: expect.any(String), limit: 5000 });
    expect(pressed(group('Rango de tiempo'))).toEqual(['1 año']);

    fireEvent.click(intervals.getByRole('button', { name: '1 minuto' }));
    await flush();
    expect(request(2)).toEqual({ interval: '1m', limit: 500 });
    expect(pressed(group('Rango de tiempo'))).toEqual([]);
    expect(pressed(intervals)).toEqual(['1 minuto']);
  });

  it('un rango intradía pide su intervalo (1D → 5m) y 5A velas semanales', async () => {
    await renderChart();
    const ranges = group('Rango de tiempo');

    fireEvent.click(ranges.getByRole('button', { name: '1 día' }));
    await flush();
    expect(request(1)).toMatchObject({ interval: '5m', limit: 5000 });
    expect(pressed(group('Intervalo de las velas'))).toEqual(['5 minutos']);

    fireEvent.click(ranges.getByRole('button', { name: '5 años' }));
    await flush();
    expect(request(2)).toMatchObject({ interval: '1w' });
  });

  it('un cambio de rango cancela la petición anterior y gana la última', async () => {
    const first = deferred<CandlesResponse>();
    const second = deferred<CandlesResponse>();
    candlesMock.mockImplementationOnce(() => first.promise);
    candlesMock.mockImplementationOnce(() => second.promise);
    await renderChart();
    expect(signalOf(0)?.aborted).toBe(false);

    fireEvent.click(group('Rango de tiempo').getByRole('button', { name: '1 día' }));
    await flush();

    expect(signalOf(0)?.aborted).toBe(true);
    expect(signalOf(1)?.aborted).toBe(false);

    // La respuesta tardía de la primera no pisa a la segunda.
    second.resolve(respond([DAILY[2]!], '5m'));
    await flush();
    first.resolve(respond(DAILY));
    await flush();

    expect(lastChart().live('Candlestick')[0]?.data).toHaveLength(1);
  });

  it('un cambio de intervalo también cancela la petición en curso', async () => {
    candlesMock.mockImplementationOnce(() => new Promise<CandlesResponse>(() => {}));
    await renderChart();

    fireEvent.click(group('Intervalo de las velas').getByRole('button', { name: '1 semana' }));
    await flush();

    expect(signalOf(0)?.aborted).toBe(true);
  });

  it('al desmontar cancela la petición en curso y quita el gráfico', async () => {
    candlesMock.mockImplementationOnce(() => new Promise<CandlesResponse>(() => {}));
    const { unmount } = await renderChart();
    const chart = lastChart();

    unmount();

    expect(signalOf(0)?.aborted).toBe(true);
    expect(chart.removed).toBe(true);
    expect(chart.crosshairHandlers).toHaveLength(0);
  });
});

describe('tipo de gráfico y preferencias', () => {
  it('cambia de tipo sin volver a pedir velas', async () => {
    await renderChart();
    const chart = lastChart();

    fireEvent.click(group('Tipo de gráfico').getByRole('button', { name: 'Línea' }));
    await flush();

    expect(candlesMock).toHaveBeenCalledTimes(1);
    expect(chart.live('Candlestick')).toHaveLength(0);
    expect(chart.live('Line')[0]?.data.map((row) => row.value)).toEqual([100, 101, 102]);
    expect(pressed(group('Tipo de gráfico'))).toEqual(['Línea']);

    for (const [name, kind] of [
      ['Barras', 'Bar'],
      ['Área', 'Area'],
      ['Heikin-Ashi', 'Candlestick'],
      ['Velas', 'Candlestick'],
    ] as const) {
      fireEvent.click(group('Tipo de gráfico').getByRole('button', { name }));
      await flush();
      expect(chart.live(kind)).toHaveLength(1);
    }
  });

  it('guarda el tipo y el último intervalo en localStorage', async () => {
    await renderChart();

    fireEvent.click(group('Tipo de gráfico').getByRole('button', { name: 'Área' }));
    fireEvent.click(group('Intervalo de las velas').getByRole('button', { name: '1 semana' }));
    await flush();

    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}')).toEqual({
      chartType: 'area',
      interval: '1w',
    });
  });

  it('un rango también guarda su intervalo', async () => {
    await renderChart();

    fireEvent.click(group('Rango de tiempo').getByRole('button', { name: '5 días' }));
    await flush();

    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}')).toEqual({ interval: '15m' });
  });

  it('abre con el tipo y el intervalo guardados', async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ chartType: 'bars', interval: '1w' }));
    await renderChart();

    expect(pressed(group('Tipo de gráfico'))).toEqual(['Barras']);
    expect(pressed(group('Intervalo de las velas'))).toEqual(['1 semana']);
    expect(lastChart().live('Bar')).toHaveLength(1);
    // Un solo pedido: no se pide primero con los valores por defecto.
    expect(candlesMock).toHaveBeenCalledTimes(1);
    expect(request(0)).toMatchObject({ interval: '1w' });
  });

  it('un intervalo guardado que no encaja en el rango pide las últimas 500 velas', async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ interval: '5m' }));
    await renderChart();

    expect(request(0)).toEqual({ interval: '5m', limit: 500 });
  });

  it('sin localStorage (bloqueado) funciona con los valores por defecto', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    await renderChart();

    expect(pressed(group('Tipo de gráfico'))).toEqual(['Velas']);
    fireEvent.click(group('Tipo de gráfico').getByRole('button', { name: 'Línea' }));
    await flush();
    expect(pressed(group('Tipo de gráfico'))).toEqual(['Línea']);
    expect(lastChart().live('Line')).toHaveLength(1);
  });

  it('la versión compacta usa área por defecto y no guarda su intervalo', async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ interval: '5m' }));
    await renderChart({ compact: true });

    expect(lastChart().live('Area')).toHaveLength(1);
    expect(request(0)).toMatchObject({ interval: '1d' });

    fireEvent.click(group('Rango de tiempo').getByRole('button', { name: '1 mes' }));
    await flush();
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}')).toEqual({ interval: '5m' });
  });
});

describe('en vivo', () => {
  const connect = () => act(async () => socket.receive('connect'));
  const emitQuote = (price: number, minutes = 0) =>
    act(async () => socket.receive('quote', makeQuote('AAPL', { price, minutes })));

  it('suscribe al símbolo y una cotización actualiza la última vela con update', async () => {
    await renderChart();
    await connect();
    const series = lastChart().live('Candlestick')[0];
    expect(socket.sentOf('subscribe')).toEqual([{ symbols: ['AAPL'] }]);

    await emitQuote(105);

    expect(series?.update).toHaveBeenCalledTimes(1);
    expect(series?.update).toHaveBeenCalledWith(
      { time: utc(2026, 12, 1), open: 101, high: 105, low: 100, close: 105 },
      undefined,
    );
    expect(series?.data).toHaveLength(3);
  });

  it('cada cotización vuelve a actualizar y el volumen sigue el color de la vela', async () => {
    await renderChart();
    await connect();
    const chart = lastChart();

    await emitQuote(105, 1);
    await emitQuote(99, 2);

    const series = chart.live('Candlestick')[0];
    expect(series?.update).toHaveBeenCalledTimes(2);
    expect(series?.update).toHaveBeenLastCalledWith(
      { time: utc(2026, 12, 1), open: 101, high: 105, low: 99, close: 99 },
      undefined,
    );
    expect(chart.live('Histogram')[0]?.update).toHaveBeenCalledTimes(2);
  });

  it('con Heikin-Ashi recalcula la última vela HA', async () => {
    await renderChart();
    await connect();
    fireEvent.click(group('Tipo de gráfico').getByRole('button', { name: 'Heikin-Ashi' }));
    await flush();
    const series = lastChart().live('Candlestick')[0];

    await emitQuote(110);

    expect(series?.update).toHaveBeenCalledTimes(1);
    // cierre HA = (101 + 110 + 100 + 110) / 4
    expect(series?.update).toHaveBeenCalledWith(
      expect.objectContaining({ close: (101 + 110 + 100 + 110) / 4 }),
      undefined,
    );
  });

  it('aplica la última cotización conocida en cuanto llegan las velas', async () => {
    const pending = deferred<CandlesResponse>();
    candlesMock.mockImplementationOnce(() => pending.promise);
    await renderChart();
    await connect();
    await emitQuote(107);

    pending.resolve(respond());
    await flush();

    const series = lastChart().live('Candlestick')[0];
    expect(series?.data[2]).toMatchObject({ close: 107, high: 107 });
  });

  it('no actualiza el gráfico mientras hay un error o no hay datos', async () => {
    candlesMock.mockImplementation(async () => respond([]));
    await renderChart();
    await connect();

    await emitQuote(105);

    expect(lastChart().live('Candlestick')[0]?.update).not.toHaveBeenCalled();
  });

  it('pide de nuevo las últimas 3 velas cada 60 s y abre la siguiente con update', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await renderChart();
    const series = lastChart().live('Candlestick')[0];
    const next = makeCandle(utc(2026, 12, 2), { open: 102, high: 104, low: 101, close: 103 });
    candlesMock.mockImplementationOnce(async () => respond([DAILY[1]!, DAILY[2]!, next]));

    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS - 1));
    expect(candlesMock).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(1));

    expect(candlesMock).toHaveBeenCalledTimes(2);
    expect(request(1)).toEqual({ interval: '1d', limit: 3 });
    expect(series?.update).toHaveBeenCalledTimes(1);
    expect(series?.update).toHaveBeenCalledWith(
      { time: utc(2026, 12, 2), open: 102, high: 104, low: 101, close: 103 },
      undefined,
    );
    expect(series?.data).toHaveLength(4);
  });

  it('un fallo del refresco no rompe el gráfico y se reintenta en el siguiente ciclo', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await renderChart();
    candlesMock.mockRejectedValueOnce(new Error('sin red'));

    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));
    expect(screen.queryByRole('alert')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));

    expect(candlesMock).toHaveBeenCalledTimes(3);
  });

  it('el refresco usa el intervalo vigente y se detiene al desmontar', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { unmount } = await renderChart();
    fireEvent.click(group('Intervalo de las velas').getByRole('button', { name: '1 semana' }));
    await flush();
    candlesMock.mockClear();

    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));
    expect(candlesMock).toHaveBeenCalledTimes(1);
    expect(request(0)).toEqual({ interval: '1w', limit: 3 });

    unmount();
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 3));
    expect(candlesMock).toHaveBeenCalledTimes(1);
  });
});

describe('leyenda y accesibilidad', () => {
  it('el gráfico es una imagen con un resumen: símbolo, intervalo, último cierre y cambio', async () => {
    await renderChart();

    const chart = screen.getByRole('img');
    const label = (chart.getAttribute('aria-label') ?? '').replaceAll(' ', ' ');
    expect(label).toContain('AAPL');
    expect(label).toContain('velas de 1 día');
    expect(label).toContain('Último cierre: USD 102.00');
    // de la apertura de la primera vela (99) al último cierre (102)
    expect(label).toContain('Cambio del periodo: +3.03%');
  });

  it('mientras carga, el resumen lo dice', async () => {
    candlesMock.mockImplementationOnce(() => new Promise<CandlesResponse>(() => {}));
    await renderChart();

    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('cargando');
  });

  it('la leyenda muestra la última vela por defecto y la de debajo del cursor al moverlo', async () => {
    await renderChart();
    const legend = () => (document.querySelector('dl')?.textContent ?? '').replaceAll(' ', ' ');

    expect(legend()).toContain('Apertura');
    expect(legend()).toContain('USD 101.00');
    expect(legend()).toContain('USD 102.00'); // cierre de la última
    expect(legend()).toContain('Vol.1.1 mil');
    expect(legend()).toContain('+1.00');
    expect(legend()).toContain('(+0.99%)');
    expect(legend()).toContain('1 dic 2026');

    act(() => lastChart().moveCrosshair(utc(2026, 11, 30)));

    expect(legend()).toContain('30 nov 2026');
    expect(legend()).toContain('Vol.1 mil');
    expect(legend()).toContain('(+1.00%)');

    act(() => lastChart().moveCrosshair(null));
    expect(legend()).toContain('1 dic 2026');
  });

  it('sin volumen (divisas) la leyenda y el gráfico omiten el volumen', async () => {
    candlesMock.mockImplementation(async () =>
      respond(DAILY.map((candle) => ({ ...candle, volume: 0 }))),
    );
    await renderChart({ symbol: 'EUR/USD', type: 'forex', currency: 'USD' });

    expect(lastChart().live('Histogram')).toHaveLength(0);
    expect(document.querySelector('dl')?.textContent).not.toContain('Vol.');
  });

  it('las velas intradía se muestran con la hora de la zona del navegador', async () => {
    const five = [
      makeCandle(utc(2026, 12, 1, 14, 30)),
      makeCandle(utc(2026, 12, 1, 14, 35), { close: 102 }),
    ];
    candlesMock.mockImplementation(async () => respond(five, '5m'));
    await renderChart();
    fireEvent.click(group('Rango de tiempo').getByRole('button', { name: '1 día' }));
    await flush();

    const times =
      lastChart()
        .live('Candlestick')[0]
        ?.data.map((row) => row.time) ?? [];
    const offset = -new Date(five[0]!.time * 1000).getTimezoneOffset() * 60;
    expect(times).toEqual(five.map((candle) => candle.time + offset));
    expect(screen.getByText(/Horas en tu zona horaria/)).toBeTruthy();
  });
});

describe('tema', () => {
  it('aplica los colores de los tokens y los actualiza al cambiar el tema', async () => {
    const { rerender } = await renderChart();
    const chart = lastChart();
    expect(chart.options).toMatchObject({ layout: { textColor: '#111111' } });

    theme.current = 'dark';
    rerender(<PriceChart {...BASE} />);
    await flush();

    expect(chart.options).toMatchObject({ layout: { textColor: '#eeeeee' } });
  });
});

describe('servidor', () => {
  it('se puede pintar en el servidor: solo controles y marcador de carga, sin crear el gráfico', () => {
    const html = renderToString(<PriceChart {...BASE} />);

    expect(html).toContain('aria-pressed');
    expect(html).toContain('Cargando el gráfico');
    expect(mock.createChart).not.toHaveBeenCalled();
    expect(candlesMock).not.toHaveBeenCalled();
  });
});
