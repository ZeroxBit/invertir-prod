// @vitest-environment jsdom
import type { Candle, CandlesResponse, InstrumentDetail, Timeframe } from '@invertir/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getCandles, getInstrument, searchInstruments } from '@/lib/api';
import { RealtimeClient, setRealtimeClient } from '@/lib/realtime';
import { FakeSocket } from '@/lib/realtime/test-utils';
import { SERIES_PALETTE_LIGHT } from './lib/colors';
import { addIndicator } from './lib/indicators/config';
import { defaultParams } from './lib/indicators/definitions';
import type { IndicatorInstance, IndicatorKind } from './lib/indicators/types';
import { PREFERENCES_KEY } from './lib/preferences';
import { syntheticCandles, utc } from './lib/test-helpers';
import { lastChart, mock, resetCharts } from './lightweight-charts-mock';
import { PriceChart, type PriceChartProps } from './price-chart';

vi.mock('lightweight-charts', async () => (await import('./lightweight-charts-mock')).mock);
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getCandles: vi.fn(),
  getInstrument: vi.fn(),
  searchInstruments: vi.fn(),
}));
vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/',
}));

const BASE: PriceChartProps = {
  symbol: 'AAPL',
  intraday: true,
  tracked: true,
  currency: 'USD',
  type: 'stock',
};

const NOW = new Date('2026-12-01T15:00:00Z');
const DAY = 86_400;
const FIRST = utc(2026, 11, 30) - 599 * DAY;
const seriesFor = (symbol: string): Candle[] =>
  syntheticCandles(
    600,
    FIRST,
    DAY,
    [...symbol].reduce((sum, ch) => sum + ch.charCodeAt(0), 1),
  );

const INSTRUMENTS: Record<string, Partial<InstrumentDetail>> = {
  MSFT: { name: 'Microsoft Corporation' },
  SPY: { name: 'SPDR S&P 500 ETF' },
  QQQ: { name: 'Invesco QQQ' },
  'EUR/USD': { name: 'Euro / US Dollar' },
  'CSPX.L': { name: 'iShares Core S&P 500 UCITS', intraday: false },
  AMD: { name: 'Advanced Micro Devices', tracked: false },
};

const candlesMock = vi.mocked(getCandles);
const instrumentMock = vi.mocked(getInstrument);
const searchMock = vi.mocked(searchInstruments);
const respond = (candles: Candle[], interval: Timeframe = '1d'): CandlesResponse => ({
  symbol: 'X',
  interval,
  candles,
});

const flush = () =>
  act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });

async function renderChart(search = '', props: Partial<PriceChartProps> = {}) {
  window.history.replaceState(null, '', `/instrumento/AAPL/grafico${search}`);
  const view = render(<PriceChart {...BASE} {...props} />);
  await flush();
  return view;
}

const stored = (indicators: IndicatorInstance[]) =>
  localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ indicators }));
function indicators(...kinds: IndicatorKind[]): IndicatorInstance[] {
  let list: IndicatorInstance[] = [];
  for (const kind of kinds) {
    const result = addIndicator(list, kind, '5m', defaultParams(kind));
    if (result.ok) list = result.instances;
  }
  return list;
}

const group = (name: string) => within(screen.getByRole('group', { name }));
const chip = (symbol: string) =>
  document.querySelector(`[data-compare="${symbol}"]`) as HTMLElement;
const compareChips = () =>
  [...document.querySelectorAll('[data-compare]')].map((el) => el.getAttribute('data-compare'));
const priceLines = () =>
  lastChart()
    .live('Line')
    .filter((series) => series.paneIndex === 0);
const busy = () => document.querySelector('[role="status"][aria-busy="true"]');
const refreshing = () => document.querySelector('[data-refreshing]');
const urlSearch = () => window.location.search;
const callsFor = (symbol: string) => candlesMock.mock.calls.filter(([target]) => target === symbol);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetCharts();
  localStorage.clear();
  candlesMock.mockReset();
  candlesMock.mockImplementation(async (symbol, query) => {
    const from = query.from ? Date.parse(query.from) / 1000 : 0;
    const inRange = seriesFor(symbol).filter((candle) => candle.time >= from);
    return respond(inRange.slice(-(query.limit ?? 500)));
  });
  instrumentMock.mockReset();
  instrumentMock.mockImplementation(
    async (symbol) =>
      ({
        symbol,
        name: symbol,
        tracked: true,
        intraday: true,
        ...INSTRUMENTS[symbol],
      }) as InstrumentDetail,
  );
  searchMock.mockReset();
  setRealtimeClient(new RealtimeClient({ createSocket: () => new FakeSocket() }));
});

afterEach(() => {
  cleanup();
  setRealtimeClient(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('estado en la URL', () => {
  it('lee ?comparar= y muestra un chip por símbolo, con el principal primero', async () => {
    await renderChart('?comparar=MSFT,SPY');

    expect(compareChips()).toEqual(['AAPL', 'MSFT', 'SPY']);
    expect(chip('MSFT').textContent).toContain('Microsoft Corporation');
    expect(chip('MSFT').textContent).toContain('%');
    expect(screen.getByRole('button', { name: /Comparar/ }).textContent).toContain('2');
  });

  it('ignora los símbolos inválidos, repetidos, el principal y los que pasan de 3, sin romperse', async () => {
    await renderChart('?comparar=MSFT,msft,AAPL,../x,%E0%A4%A,SPY,QQQ,EUR_USD');

    expect(compareChips()).toEqual(['AAPL', 'MSFT', 'SPY', 'QQQ']);
  });

  it('con un parámetro vacío no hay comparación', async () => {
    await renderChart('?comparar=');

    expect(document.querySelector('[data-compare]')).toBeNull();
    expect(candlesMock).toHaveBeenCalledTimes(1);
  });

  it('se puede pintar en el servidor con el valor del parámetro (hidratación idéntica)', () => {
    const html = renderToString(<PriceChart {...BASE} initialCompare="MSFT,EUR_USD" />);

    expect(html).toContain('data-compare="MSFT"');
    expect(html).toContain('data-compare="EUR/USD"');
    expect(mock.createChart).not.toHaveBeenCalled();
  });

  it('la versión compacta ignora la comparación', async () => {
    await renderChart('?comparar=MSFT', { compact: true });

    expect(document.querySelector('[data-compare]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Comparar/ })).toBeNull();
    expect(instrumentMock).not.toHaveBeenCalled();
    expect(callsFor('MSFT')).toHaveLength(0);
  });
});

describe('añadir y quitar', () => {
  async function addFromDialog(text: string) {
    fireEvent.click(screen.getByRole('button', { name: /Comparar/ }));
    searchMock.mockResolvedValue({
      results: [
        { symbol: text.toUpperCase(), name: text, exchange: 'X', type: 'stock', currency: 'USD' },
      ],
    });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
    await act(() => new Promise((resolve) => setTimeout(resolve, 260)));
    fireEvent.click(screen.getByRole('option', { name: new RegExp(text, 'i') }));
    await flush();
  }

  it('elegir un resultado en el buscador añade el símbolo y lo escribe en la URL (la coma, tal cual)', async () => {
    await renderChart();

    await addFromDialog('spy');
    expect(urlSearch()).toBe('?comparar=SPY');
    await addFromDialog('eur/usd');

    expect(urlSearch()).toBe('?comparar=SPY,EUR_USD');
    expect(compareChips()).toEqual(['AAPL', 'SPY', 'EUR/USD']);
  });

  it('quitar un chip lo quita de la URL, y al quitar el último desaparece el parámetro', async () => {
    await renderChart('?comparar=MSFT,SPY');

    fireEvent.click(screen.getByRole('button', { name: 'Quitar MSFT de la comparación' }));
    await flush();
    expect(urlSearch()).toBe('?comparar=SPY');

    fireEvent.click(screen.getByRole('button', { name: 'Quitar SPY de la comparación' }));
    await flush();
    expect(urlSearch()).toBe('');
    expect(document.querySelector('[data-compare]')).toBeNull();
  });

  it('con 3 comparados el diálogo explica que hay que quitar alguno', async () => {
    await renderChart('?comparar=MSFT,SPY,QQQ');

    fireEvent.click(screen.getByRole('button', { name: /Comparar/ }));

    expect(screen.getByRole('note').textContent).toContain('Máximo 3 símbolos');
  });

  it('conserva el resto de la consulta al escribir el parámetro', async () => {
    window.history.replaceState(null, '', '/instrumento/AAPL/grafico?otro=1');
    render(<PriceChart {...BASE} />);
    await flush();

    await addFromDialog('spy');

    expect(urlSearch()).toBe('?otro=1&comparar=SPY');
  });
});

describe('modo comparación', () => {
  it('todas las series son líneas y cada comparado usa sus velas y los colores de la paleta', async () => {
    await renderChart('?comparar=MSFT,SPY');

    expect(priceLines()).toHaveLength(3);
    expect(
      priceLines()
        .slice(1)
        .map((series) => series.options.color),
    ).toEqual(SERIES_PALETTE_LIGHT.slice(0, 2));
    // Cada serie parte de 0 % en su primera vela visible (el 1 de dic de 2025).
    const base = priceLines()[1]?.data.find((row) => row.time === utc(2025, 12, 1));
    expect(base?.value).toBe(0);
  });

  it('pide a cada símbolo la MISMA petición que al principal (intervalo, rango y calentamiento)', async () => {
    await renderChart('?comparar=MSFT');

    expect(callsFor('MSFT')[0]?.[1]).toEqual(callsFor('AAPL')[0]?.[1]);
  });

  it('el selector de tipo queda bloqueado en "Línea" y al quitar la última comparación vuelve el tipo anterior', async () => {
    await renderChart('?comparar=MSFT');
    const types = group('Tipo de gráfico');

    expect(types.getByRole('button', { name: 'Línea' }).getAttribute('aria-pressed')).toBe('true');
    for (const button of types.getAllByRole('button'))
      expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(lastChart().live('Candlestick')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Quitar MSFT de la comparación' }));
    await flush();

    expect(types.getByRole('button', { name: 'Velas' }).getAttribute('aria-pressed')).toBe('true');
    for (const button of types.getAllByRole('button'))
      expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(lastChart().live('Candlestick')).toHaveLength(1);
    expect(priceLines()).toHaveLength(0);
  });

  it('respeta el tipo guardado: al terminar de comparar vuelve a él', async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ chartType: 'bars' }));
    await renderChart('?comparar=MSFT');
    expect(lastChart().live('Bar')).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Quitar MSFT de la comparación' }));
    await flush();

    expect(lastChart().live('Bar')).toHaveLength(1);
  });

  it('el resumen accesible lo dice', async () => {
    await renderChart('?comparar=MSFT,SPY');

    expect(screen.getByRole('img').getAttribute('aria-label')).toContain(
      'Comparado con MSFT, SPY: el eje es el cambio en porcentaje.',
    );
  });
});

describe('casos especiales', () => {
  it('un comparado sin intradía en un intervalo intradía no se pinta: "Solo velas diarias"', async () => {
    await renderChart('?comparar=CSPX.L,MSFT');
    group('Rango de tiempo').getByRole('button', { name: '1 mes' }).click();
    await flush();

    expect(chip('CSPX.L').textContent).toContain('Solo velas diarias');
    expect(chip('MSFT').textContent).toContain('%');
    expect(callsFor('CSPX.L').filter(([, query]) => query.interval === '1h')).toHaveLength(0);
    expect(priceLines()).toHaveLength(2); // principal + MSFT
  });

  it('con velas diarias el mismo ETF sí se pinta', async () => {
    await renderChart('?comparar=CSPX.L');

    expect(chip('CSPX.L').textContent).toContain('%');
    expect(priceLines()).toHaveLength(2);
  });

  it('un comparado sin seguimiento: chip "Sin datos" y no se piden sus velas', async () => {
    await renderChart('?comparar=AMD,SPY');

    expect(chip('AMD').textContent).toContain('Sin datos');
    expect(callsFor('AMD')).toHaveLength(0);
    expect(priceLines()).toHaveLength(2);
  });

  it('un error en un símbolo no tumba el gráfico: su chip lo dice y los demás siguen', async () => {
    candlesMock.mockImplementation(async (symbol, query) => {
      if (symbol === 'MSFT') throw new Error('500');
      const from = query.from ? Date.parse(query.from) / 1000 : 0;
      return respond(seriesFor(symbol).filter((candle) => candle.time >= from));
    });
    await renderChart('?comparar=MSFT,SPY');

    expect(chip('MSFT').textContent).toContain('No se pudo cargar');
    expect(chip('SPY').textContent).toContain('%');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(priceLines()).toHaveLength(2);
  });

  it('el chip dice "Cargando…" mientras llegan las velas del comparado, sin tocar el gráfico principal', async () => {
    let release: (value: CandlesResponse) => void = () => {};
    candlesMock.mockImplementation((symbol, query) => {
      if (symbol === 'SPY') return new Promise<CandlesResponse>((resolve) => (release = resolve));
      const from = query.from ? Date.parse(query.from) / 1000 : 0;
      return Promise.resolve(respond(seriesFor(symbol).filter((candle) => candle.time >= from)));
    });
    await renderChart('?comparar=SPY');

    expect(chip('SPY').textContent).toContain('Cargando…');
    expect(busy()).toBeNull(); // sin Skeleton: el principal ya está
    release(respond(seriesFor('SPY').filter((candle) => candle.time >= utc(2025, 12, 1))));
    await flush();
    expect(chip('SPY').textContent).toContain('%');
  });
});

describe('indicadores al comparar', () => {
  it('los superpuestos se ocultan con "Oculto al comparar", los de panel siguen, y todo vuelve al salir', async () => {
    stored(indicators('sma', 'rsi'));
    await renderChart('?comparar=MSFT');

    const indicatorChip = (id: string) =>
      document.querySelector(`[data-indicator="${id}"]`) as HTMLElement;
    expect(indicatorChip('sma-1').textContent).toContain('Oculto al comparar');
    expect(indicatorChip('rsi-1').textContent).not.toContain('Oculto');
    expect(indicatorChip('rsi-1').textContent).toMatch(/\d+\.\d\d/);
    expect(priceLines()).toHaveLength(2); // principal + MSFT, sin la SMA

    fireEvent.click(screen.getByRole('button', { name: 'Quitar MSFT de la comparación' }));
    await flush();

    expect(indicatorChip('sma-1').textContent).not.toContain('Oculto');
    expect(lastChart().live('Candlestick')).toHaveLength(1);
    expect(priceLines()).toHaveLength(1); // la SMA otra vez
  });
});

describe('en vivo', () => {
  it('la cotización de un comparado actualiza su serie', async () => {
    const socket = new FakeSocket();
    setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
    await renderChart('?comparar=MSFT');
    await act(async () => socket.receive('connect'));
    const compared = priceLines()[1];
    compared?.update.mockClear();
    const last = seriesFor('MSFT').at(-1) as Candle;

    await act(async () =>
      socket.receive('quote', {
        symbol: 'MSFT',
        price: last.close * 1.5,
        change: 1,
        changePercent: 1,
        volume: 1,
        previousClose: 1,
        dayHigh: 1,
        dayLow: 1,
        updatedAt: new Date((last.time + 3600) * 1000).toISOString(),
      }),
    );

    expect(compared?.update).toHaveBeenCalledTimes(1);
    expect(compared?.update.mock.calls[0]?.[0].time).toBe(last.time);
  });
});

describe('recarga sin parpadeo', () => {
  const rangeButton = (name: string) => group('Rango de tiempo').getByRole('button', { name });

  it('la primera carga muestra el Skeleton, y no las siguientes', async () => {
    let release: (value: CandlesResponse) => void = () => {};
    candlesMock.mockImplementationOnce(
      () => new Promise<CandlesResponse>((resolve) => (release = resolve)),
    );
    window.history.replaceState(null, '', '/instrumento/AAPL/grafico');
    render(<PriceChart {...BASE} />);
    await flush();
    expect(busy()?.textContent).toContain('Cargando el gráfico');
    expect(refreshing()).toBeNull();

    release(respond(seriesFor('AAPL').filter((candle) => candle.time >= utc(2025, 12, 1))));
    await flush();
    expect(busy()).toBeNull();
  });

  it('al cambiar de rango conserva el gráfico con los datos actuales y un indicador discreto', async () => {
    await renderChart();
    const chart = lastChart();
    const candles = chart.live('Candlestick')[0];
    let release: (value: CandlesResponse) => void = () => {};
    candlesMock.mockImplementationOnce(
      () => new Promise<CandlesResponse>((resolve) => (release = resolve)),
    );

    fireEvent.click(rangeButton('5 años'));
    await flush();

    expect(busy()).toBeNull(); // no hay Skeleton a pantalla completa
    expect(refreshing()?.textContent).toContain('Actualizando');
    expect(candles?.removed).toBe(false);
    expect(candles?.data.length).toBeGreaterThan(100); // los datos de antes siguen ahí
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Actualizando datos');
    expect(mock.createChart).toHaveBeenCalledTimes(1);

    release(respond(seriesFor('AAPL'), '1w'));
    await flush();
    expect(refreshing()).toBeNull();
    expect(candles?.data).toHaveLength(600);
  });

  it('mientras recarga no aplica cotizaciones ni refrescos de la selección anterior', async () => {
    const socket = new FakeSocket();
    setRealtimeClient(new RealtimeClient({ createSocket: () => socket }));
    await renderChart();
    await act(async () => socket.receive('connect'));
    candlesMock.mockImplementationOnce(() => new Promise<CandlesResponse>(() => {}));
    fireEvent.click(rangeButton('5 años'));
    await flush();
    const candles = lastChart().live('Candlestick')[0];
    candles?.update.mockClear();
    const last = seriesFor('AAPL').at(-1) as Candle;

    await act(async () =>
      socket.receive('quote', {
        symbol: 'AAPL',
        price: 1,
        change: 1,
        changePercent: 1,
        volume: 1,
        previousClose: 1,
        dayHigh: 1,
        dayLow: 1,
        updatedAt: new Date((last.time + 3600) * 1000).toISOString(),
      }),
    );

    expect(candles?.update).not.toHaveBeenCalled();
  });

  it('subir el calentamiento (añadir una media larga) recarga sin Skeleton y conserva el zoom', async () => {
    await renderChart();
    const chart = lastChart();
    // El usuario ha hecho zoom a unos meses del año.
    chart.visibleRange = { from: utc(2026, 6, 1), to: utc(2026, 9, 1) };
    chart.fitContent.mockClear();
    let release: (value: CandlesResponse) => void = () => {};
    candlesMock.mockImplementationOnce((symbol, query) => {
      const from = query.from ? Date.parse(query.from) / 1000 : 0;
      const data = respond(seriesFor(symbol).filter((candle) => candle.time >= from));
      return new Promise<CandlesResponse>((resolve) => (release = () => resolve(data)));
    });

    fireEvent.click(screen.getByRole('button', { name: /Indicadores/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^SMA/ }));
    await flush();
    expect(busy()).toBeNull();
    expect(refreshing()).not.toBeNull();

    release(respond([]));
    await flush();

    expect(refreshing()).toBeNull();
    expect(chart.visibleRange).toEqual({ from: utc(2026, 6, 1), to: utc(2026, 9, 1) });
    expect(chart.fitContent).not.toHaveBeenCalled();
    expect(chart.visibleLogicalRange).toBeNull();
  });

  it('cambiar de rango SÍ encuadra el rango nuevo (no conserva el zoom)', async () => {
    await renderChart();
    const chart = lastChart();
    chart.visibleRange = { from: utc(2026, 6, 1), to: utc(2026, 9, 1) };
    chart.fitContent.mockClear();

    fireEvent.click(rangeButton('5 años'));
    await flush();

    expect(chart.fitContent).toHaveBeenCalled();
  });

  it('añadir un comparado no recarga el principal ni toca el zoom', async () => {
    await renderChart();
    const chart = lastChart();
    chart.visibleRange = { from: utc(2026, 6, 1), to: utc(2026, 9, 1) };
    const calls = callsFor('AAPL').length;

    window.history.replaceState(null, '', '/instrumento/AAPL/grafico?comparar=MSFT');
    await act(async () => window.dispatchEvent(new Event('invertir:comparar')));
    await flush();

    expect(callsFor('AAPL')).toHaveLength(calls);
    expect(busy()).toBeNull();
    expect(chip('MSFT').textContent).toContain('%');
    expect(mock.createChart).toHaveBeenCalledTimes(1);
  });

  it('un error en la recarga sustituye el gráfico por el aviso, con "Reintentar"', async () => {
    await renderChart();
    candlesMock.mockRejectedValueOnce(new Error('500'));

    fireEvent.click(rangeButton('5 años'));
    await flush();

    expect(screen.getByRole('alert').textContent).toContain('No se pudieron cargar');
    expect(refreshing()).toBeNull();
  });
});
