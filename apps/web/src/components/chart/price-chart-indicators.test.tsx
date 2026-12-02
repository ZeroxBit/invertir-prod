// @vitest-environment jsdom
import { sma } from '@invertir/indicators';
import type { Candle, CandlesResponse, Timeframe } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCandles } from '@/lib/api';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket, makeQuote } from '@/lib/realtime/test-utils';
import { addIndicator } from './lib/indicators/config';
import { defaultParams } from './lib/indicators/definitions';
import { PANEL_HEIGHT, type IndicatorInstance, type IndicatorKind } from './lib/indicators/types';
import { PREFERENCES_KEY } from './lib/preferences';
import { syntheticCandles, utc } from './lib/test-helpers';
import { lastChart, mock, resetCharts } from './lightweight-charts-mock';
import { PriceChart, type PriceChartProps } from './price-chart';

vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock);
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getCandles: vi.fn(),
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));

const BASE: PriceChartProps = {
  symbol: 'AAPL',
  intraday: true,
  tracked: true,
  currency: 'USD',
  type: 'stock',
};

/** Hoy es el 1 de diciembre de 2026, 15:00 UTC. */
const NOW = new Date('2026-12-01T15:00:00Z');
const DAY = 86_400;
/** 600 velas diarias que terminan el 30 de noviembre de 2026. */
const DAILY: Candle[] = syntheticCandles(600, utc(2026, 11, 30) - 599 * DAY, DAY);
const CLOSES = DAILY.map((candle) => candle.close);
/** La primera vela visible con el rango por defecto (1A): el 1 de diciembre de 2025. */
const VISIBLE_FROM = utc(2025, 12, 1);
const VISIBLE_START = DAILY.findIndex((candle) => candle.time >= VISIBLE_FROM);

const candlesMock = vi.mocked(getCandles);
const respond = (candles: Candle[] = DAILY, interval: Timeframe = '1d'): CandlesResponse => ({
  symbol: 'AAPL',
  interval,
  candles,
});

const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
  });

const stored = (indicators: IndicatorInstance[]) =>
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ indicators }));

function list(
  ...kinds: Array<IndicatorKind | [IndicatorKind, Record<string, number>]>
): IndicatorInstance[] {
  let result: IndicatorInstance[] = [];
  for (const entry of kinds) {
    const [kind, params] = Array.isArray(entry) ? entry : [entry, undefined];
    const added = addIndicator(result, kind, '5m', params ?? defaultParams(kind));
    if (added.ok) result = added.instances;
  }
  return result;
}

async function renderChart(props: Partial<PriceChartProps> = {}) {
  const view = render(<PriceChart {...BASE} {...props} />);
  await flush();
  return view;
}

const menuButton = () => screen.getByRole('button', { name: /Indicadores/ });
async function addFromMenu(name: RegExp | string) {
  fireEvent.click(menuButton());
  fireEvent.click(screen.getByRole('menuitem', { name: new RegExp(`^${name}`) }));
  await flush();
}

const request = (n: number) => candlesMock.mock.calls[n]?.[1];
const lines = (pane: number) =>
  lastChart()
    .live('Line')
    .filter((series) => series.paneIndex === pane);
const box = () => document.querySelector<HTMLElement>('[role="img"]')?.parentElement as HTMLElement;

let socket: FakeSocket;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetCharts();
  localStorage.clear();
  candlesMock.mockReset();
  // Como la API: las velas desde `from` (si lo hay) y, como mucho, las últimas `limit`.
  candlesMock.mockImplementation(async (_symbol, query) => {
    const from = query.from ? Date.parse(query.from) / 1000 : 0;
    const inRange = DAILY.filter((candle) => candle.time >= from);
    return respond(inRange.slice(-(query.limit ?? 500)));
  });
  socket = new FakeSocket();
  setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('menú en la barra del gráfico', () => {
  it('el gráfico completo tiene el botón "Indicadores"', async () => {
    await renderChart();

    expect(menuButton().getAttribute('aria-haspopup')).toBe('menu');
  });

  it('la versión compacta no lo tiene', async () => {
    await renderChart({ compact: true });

    expect(screen.queryByRole('button', { name: /Indicadores/ })).toBeNull();
    expect(screen.queryByRole('list', { name: 'Indicadores activos' })).toBeNull();
  });

  it('la versión compacta ignora los indicadores guardados', async () => {
    stored(list('sma', 'rsi'));
    await renderChart({ compact: true });

    expect(lastChart().live('Line')).toHaveLength(0);
    expect(lastChart().live('Area')).toHaveLength(1);
    expect(request(0)).toEqual({
      interval: '1d',
      from: '2025-12-01T00:00:00.000Z',
      limit: 5000,
    });
  });

  it('sin intradía el VWAP está deshabilitado en el menú', async () => {
    await renderChart();
    fireEvent.click(menuButton());

    expect(screen.getByRole('menuitem', { name: /^VWAP/ }).getAttribute('aria-disabled')).toBe(
      'true',
    );
  });
});

describe('añadir, editar y quitar', () => {
  it('añadir una SMA la dibuja sobre el precio, la muestra como chip y la guarda', async () => {
    await renderChart();

    await addFromMenu('SMA');

    expect(screen.getByRole('list', { name: 'Indicadores activos' }).textContent).toContain(
      'SMA 20',
    );
    expect(lines(0)).toHaveLength(1);
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}').indicators).toEqual([
      { id: 'sma-1', kind: 'sma', params: { period: 20 }, slot: 0 },
    ]);
  });

  it('un indicador de panel crea su panel y el gráfico crece para que el precio siga mandando', async () => {
    await renderChart({ height: 520 });
    expect(box().style.height).toBe('520px');

    await addFromMenu('RSI');
    expect(box().style.height).toBe(`${520 + PANEL_HEIGHT}px`);
    await addFromMenu('MACD');
    expect(box().style.height).toBe(`${520 + 2 * PANEL_HEIGHT}px`);

    // El volumen es el panel 1; los indicadores, el 2 y el 3.
    expect(lines(2)).toHaveLength(1);
    expect(
      lastChart()
        .live('Histogram')
        .map((series) => series.paneIndex)
        .sort(),
    ).toEqual([1, 3]);
  });

  it('un superpuesto no cambia el alto del gráfico', async () => {
    await renderChart({ height: 520 });

    await addFromMenu('SMA');
    await addFromMenu('Bollinger');

    expect(box().style.height).toBe('520px');
  });

  it('editar los parámetros actualiza el chip y el gráfico, y se guarda', async () => {
    await renderChart();
    await addFromMenu('SMA');

    fireEvent.click(screen.getByRole('button', { name: 'Editar SMA 20' }));
    fireEvent.change(screen.getByLabelText('Periodo'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    await flush();

    expect(screen.getByRole('list', { name: 'Indicadores activos' }).textContent).toContain(
      'SMA 50',
    );
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}').indicators[0]).toMatchObject({
      id: 'sma-1',
      params: { period: 50 },
    });
    // Con la media nueva (50) hay velas de calentamiento para ella: el último valor es el de la SMA 50.
    const values = lines(0)[0]?.data.map((row) => row.value ?? null) ?? [];
    expect(values.at(-1)).toBeCloseTo(
      sma(CLOSES.slice(-values.length), 50).at(-1) ?? Number.NaN,
      10,
    );
    expect(values.filter((value) => value === null)).toHaveLength(49);
  });

  it('quitar un indicador lo quita del gráfico y de lo guardado', async () => {
    await renderChart();
    await addFromMenu('RSI');
    expect(lines(2)).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Quitar RSI 14' }));
    await flush();

    expect(screen.queryByRole('list', { name: 'Indicadores activos' })).toBeNull();
    expect(lastChart().live('Line')).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}').indicators).toEqual([]);
    expect(box().style.height).toBe('420px');
  });

  it('se pueden tener varias instancias del mismo tipo con sus colores', async () => {
    await renderChart();

    await addFromMenu('SMA');
    await addFromMenu('SMA');

    const colors = lines(0).map((series) => series.options.color);
    expect(colors).toHaveLength(2);
    expect(colors[0]).not.toBe(colors[1]);
    expect(
      [...document.querySelectorAll('[data-indicator]')].map((chip) =>
        chip.getAttribute('data-indicator'),
      ),
    ).toEqual(['sma-1', 'sma-2']);
  });
});

describe('límites', () => {
  it('con 8 superpuestos el menú lo dice y no deja añadir más', async () => {
    stored(
      list(
        ...Array.from({ length: 8 }, (_, i): [IndicatorKind, Record<string, number>] => [
          'sma',
          { period: 5 + i },
        ]),
      ),
    );
    await renderChart();

    fireEvent.click(menuButton());

    expect(
      screen.getByText('Máximo 8 indicadores sobre el precio: quita alguno para añadir otro'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: /^EMA/ }));
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
  });

  it('con 4 paneles también', async () => {
    stored(list('rsi', 'macd', 'atr', 'obv'));
    await renderChart();

    fireEvent.click(menuButton());

    expect(
      screen.getByText('Máximo 4 paneles de indicadores: quita alguno para añadir otro'),
    ).toBeTruthy();
  });
});

describe('calentamiento', () => {
  it('sin indicadores no pide velas de más', async () => {
    await renderChart();

    expect(candlesMock).toHaveBeenCalledTimes(1);
    expect(request(0)).toEqual({ interval: '1d', from: '2025-12-01T00:00:00.000Z', limit: 5000 });
    expect(lastChart().visibleLogicalRange).toBeNull();
  });

  it('con indicadores guardados pide velas EXTRA antes del rango y enseña solo el rango pedido', async () => {
    stored(list(['sma', { period: 200 }]));
    await renderChart();

    expect(candlesMock).toHaveBeenCalledTimes(1);
    const from = Date.parse(request(0)?.from ?? '');
    // SMA 200: 204 velas → escalón de 350 → 560 días antes del 1 de diciembre de 2025.
    expect(Date.parse('2025-12-01T00:00:00Z') - from).toBeGreaterThanOrEqual(560 * 86_400_000);
    expect(request(0)?.limit).toBe(5000);
    // El gráfico enseña desde la primera vela del rango.
    expect(lastChart().visibleLogicalRange).toEqual({
      from: VISIBLE_START - 0.5,
      to: DAILY.length - 1 + 4,
    });
    // ...y el indicador ya es válido en ella.
    const values = lines(0)[0]?.data.map((row) => row.value ?? null);
    expect(values?.[VISIBLE_START]).not.toBeNull();
    expect(values?.[198]).toBeNull();
    expect(values?.[199]).not.toBeNull();
  });

  it('añadir una media más larga que el calentamiento pedido vuelve a pedir las velas', async () => {
    await renderChart();
    expect(candlesMock).toHaveBeenCalledTimes(1);

    await addFromMenu('SMA'); // SMA 20: escalón de 60
    expect(candlesMock).toHaveBeenCalledTimes(2);
    const first = Date.parse(request(1)?.from ?? '');
    expect(first).toBeLessThan(Date.parse('2025-12-01T00:00:00Z'));

    fireEvent.click(screen.getByRole('button', { name: 'Editar SMA 20' }));
    fireEvent.change(screen.getByLabelText('Periodo'), { target: { value: '200' } });
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    await flush();

    expect(candlesMock).toHaveBeenCalledTimes(3); // escalón de 350
    expect(Date.parse(request(2)?.from ?? '')).toBeLessThan(first);
  });

  it('un indicador que cabe en el calentamiento ya pedido no vuelve a pedir velas', async () => {
    stored(list(['sma', { period: 200 }]));
    await renderChart();
    expect(candlesMock).toHaveBeenCalledTimes(1);

    await addFromMenu('RSI'); // 84 velas: cabe en el escalón de 350

    expect(candlesMock).toHaveBeenCalledTimes(1);
    expect(lines(2)).toHaveLength(1);
  });

  it('quitar un indicador no baja el calentamiento: no se vuelve a cargar', async () => {
    stored(list(['sma', { period: 200 }], 'rsi'));
    await renderChart();
    expect(candlesMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Quitar SMA 200' }));
    await flush();

    expect(candlesMock).toHaveBeenCalledTimes(1);
    expect(lines(0)).toHaveLength(0);
  });

  it('con "últimas 500 velas" (un intervalo que no encaja) amplía el límite', async () => {
    stored(list(['sma', { period: 200 }]));
    await renderChart();

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Intervalo de las velas' })).getByRole('button', {
        name: '1 minuto',
      }),
    );
    await flush();

    expect(request(1)).toEqual({ interval: '1m', limit: 500 + 350 });
    expect(lastChart().visibleLogicalRange?.from).toBeGreaterThan(0);
  });

  it('un rango sin velas (alternativa) también se amplía con el calentamiento', async () => {
    stored(list('rsi'));
    await renderChart();
    candlesMock.mockClear();
    candlesMock
      .mockResolvedValueOnce(respond([], '5m'))
      .mockResolvedValueOnce(respond(syntheticCandles(300, utc(2026, 11, 30, 14, 30), 300), '5m'));

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Rango de tiempo' })).getByRole('button', {
        name: '1 día',
      }),
    );
    await flush();

    expect(request(1)).toEqual({ interval: '5m', limit: 80 + 150 });
  });
});

describe('persistencia', () => {
  it('abre con los indicadores guardados (compartidos entre símbolos)', async () => {
    stored(list(['sma', { period: 50 }], 'macd'));
    await renderChart({ symbol: 'MSFT' });

    expect(screen.getByRole('list', { name: 'Indicadores activos' }).textContent).toContain(
      'SMA 50',
    );
    expect(screen.getByRole('list', { name: 'Indicadores activos' }).textContent).toContain(
      'MACD 12, 26, 9',
    );
    expect(lines(0)).toHaveLength(1);
    expect(lines(2)).toHaveLength(2);
  });

  it('lo guardado corrupto se descarta y el gráfico funciona sin indicadores', async () => {
    localStorage.setItem(
      PREFERENCES_KEY,
      '{"indicators":[{"id":"x-1","kind":"hack","params":{},"slot":0},"basura"]}',
    );
    await renderChart();

    expect(screen.queryByRole('list', { name: 'Indicadores activos' })).toBeNull();
    // Un año de velas (sin calentamiento, porque no hay indicadores).
    expect(lastChart().live('Candlestick')[0]?.data.length).toBe(365);
  });

  it('un JSON roto tampoco lo rompe', async () => {
    localStorage.setItem(PREFERENCES_KEY, '{"indicators":[{');
    await renderChart();

    expect(screen.queryByRole('list', { name: 'Indicadores activos' })).toBeNull();
    expect(candlesMock).toHaveBeenCalledTimes(1);
  });

  it('los parámetros fuera de rango guardados se descartan y los válidos se conservan', async () => {
    localStorage.setItem(
      PREFERENCES_KEY,
      JSON.stringify({
        indicators: [
          { id: 'sma-1', kind: 'sma', params: { period: 9999 }, slot: 0 },
          { id: 'rsi-1', kind: 'rsi', params: { period: 14 }, slot: 1 },
        ],
      }),
    );
    await renderChart();

    const chips = [...document.querySelectorAll('[data-indicator]')].map((chip) =>
      chip.getAttribute('data-indicator'),
    );
    expect(chips).toEqual(['rsi-1']);
  });

  it('sin localStorage (bloqueado) se puede añadir un indicador igualmente', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    await renderChart();

    await addFromMenu('SMA');

    expect(screen.getByRole('list', { name: 'Indicadores activos' }).textContent).toContain(
      'SMA 20',
    );
    expect(lines(0)).toHaveLength(1);
  });
});

describe('VWAP', () => {
  it('en intradía (rango 1D, 5m) se puede añadir y se dibuja', async () => {
    candlesMock.mockImplementation(async () =>
      respond(syntheticCandles(200, utc(2026, 11, 30, 14, 30), 300), '5m'),
    );
    await renderChart();
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Rango de tiempo' })).getByRole('button', {
        name: '1 día',
      }),
    );
    await flush();

    await addFromMenu('VWAP');

    expect(screen.getByRole('list', { name: 'Indicadores activos' }).textContent).toContain('VWAP');
    expect(lines(0)).toHaveLength(1);
  });

  it('un VWAP guardado se queda inactivo con velas diarias (el chip lo explica) y no se dibuja', async () => {
    stored(list('vwap'));
    await renderChart();

    expect(screen.getByRole('list', { name: 'Indicadores activos' }).textContent).toContain(
      'solo intradía',
    );
    expect(lastChart().live('Line')).toHaveLength(0);
    // Sin velas extra: no se calcula, no necesita calentamiento.
    expect(request(0)?.from).toBe('2025-12-01T00:00:00.000Z');
  });
});

describe('en vivo y accesibilidad', () => {
  it('una cotización actualiza la última vela del indicador', async () => {
    stored(list(['sma', { period: 5 }]));
    await renderChart();
    await act(async () => socket.receive('connect'));
    const series = lines(0)[0];
    series?.update.mockClear();

    await act(async () =>
      socket.receive(
        'quote',
        makeQuote('AAPL', { price: 777 }) && {
          ...makeQuote('AAPL', { price: 777 }),
          updatedAt: new Date((DAILY[DAILY.length - 1]!.time + 3600) * 1000).toISOString(),
        },
      ),
    );

    expect(series?.update).toHaveBeenCalledTimes(1);
    expect(series?.update.mock.calls[0]?.[0].value).toBeCloseTo(
      sma([...CLOSES.slice(0, -1), 777], 5).at(-1) ?? Number.NaN,
      10,
    );
  });

  it('el resumen accesible del gráfico nombra los indicadores', async () => {
    stored(list(['sma', { period: 50 }], 'rsi'));
    await renderChart();

    expect(screen.getByRole('img').getAttribute('aria-label')).toContain(
      'Indicadores: SMA 50, RSI 14.',
    );
  });

  it('el cambio del periodo del resumen parte de la primera vela VISIBLE, no de la de calentamiento', async () => {
    await renderChart();
    const plain = screen.getByRole('img').getAttribute('aria-label');
    cleanup();
    resetCharts();
    stored(list(['sma', { period: 200 }]));
    await renderChart();

    const warm = screen
      .getByRole('img')
      .getAttribute('aria-label')
      ?.replace(/ Indicadores:.*$/, '');
    expect(warm).toBe(plain);
  });

  it('el gráfico se crea una sola vez aunque se cambien los indicadores', async () => {
    await renderChart();
    await addFromMenu('SMA');
    await addFromMenu('RSI');

    expect(mock.createChart).toHaveBeenCalledTimes(1);
  });
});
