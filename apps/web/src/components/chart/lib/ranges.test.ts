import { TIMEFRAMES, isIntraday } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import {
  COMPACT_RANGE_IDS,
  LAST_CANDLES,
  MAX_CANDLES,
  RANGE_IDS,
  RANGES,
  buildCandlesRequest,
  initialSelection,
  intervalFitsRange,
  isIntervalAvailable,
  isRangeId,
  rangeSelection,
  selectInterval,
} from './ranges';

/** Martes 1 de diciembre de 2026, 15:00 UTC. */
const NOW = new Date('2026-12-01T15:00:00.000Z');

describe('tabla de rangos', () => {
  it('cada rango fija el intervalo del encargo', () => {
    const intervals = Object.fromEntries(
      RANGE_IDS.map((id) => [id, rangeSelection(id, true).interval]),
    );
    expect(intervals).toEqual({
      '1D': '5m',
      '5D': '15m',
      '1M': '1h',
      '3M': '1d',
      '6M': '1d',
      YTD: '1d',
      '1A': '1d',
      '5A': '1w',
      MAX: '1M',
    });
  });

  it('sin intradía, 1D, 5D y 1M usan velas diarias y el resto no cambia', () => {
    for (const id of RANGE_IDS) {
      const { interval } = rangeSelection(id, false);
      expect(isIntraday(interval)).toBe(false);
    }
    expect(rangeSelection('1D', false).interval).toBe('1d');
    expect(rangeSelection('5D', false).interval).toBe('1d');
    expect(rangeSelection('1M', false).interval).toBe('1d');
    expect(rangeSelection('5A', false).interval).toBe('1w');
    expect(rangeSelection('MAX', false).interval).toBe('1M');
  });

  it('los rangos compactos existen en la tabla', () => {
    expect(COMPACT_RANGE_IDS).toEqual(['1D', '1M', '1A', '5A']);
    for (const id of COMPACT_RANGE_IDS) expect(RANGES[id]).toBeDefined();
  });

  it('isRangeId valida', () => {
    expect(isRangeId('YTD')).toBe(true);
    expect(isRangeId('10A')).toBe(false);
    expect(isRangeId(null)).toBe(false);
  });
});

describe('buildCandlesRequest', () => {
  const request = (range: Parameters<typeof rangeSelection>[0], intraday = true) =>
    buildCandlesRequest(rangeSelection(range, intraday), NOW);

  it('1D, 5D y 1M intradía retroceden desde ahora, sin redondear', () => {
    expect(request('1D').query).toEqual({
      interval: '5m',
      from: '2026-11-30T15:00:00.000Z',
      limit: MAX_CANDLES,
    });
    expect(request('5D').query.from).toBe('2026-11-26T15:00:00.000Z');
    expect(request('1M').query.from).toBe('2026-11-01T15:00:00.000Z');
  });

  it('con velas diarias o más largas el from se redondea a las 00:00 UTC', () => {
    expect(request('3M').query.from).toBe('2026-09-01T00:00:00.000Z');
    expect(request('6M').query.from).toBe('2026-06-02T00:00:00.000Z');
    expect(request('1A').query.from).toBe('2025-12-01T00:00:00.000Z');
    expect(request('5A').query.from).toBe('2021-12-01T00:00:00.000Z');
  });

  it('YTD empieza el 1 de enero (UTC) del año en curso', () => {
    expect(request('YTD').query).toEqual({
      interval: '1d',
      from: '2026-01-01T00:00:00.000Z',
      limit: MAX_CANDLES,
    });
  });

  it('Máx no lleva from ni alternativa', () => {
    expect(request('MAX')).toEqual({
      query: { interval: '1M', limit: MAX_CANDLES },
      visible: {},
    });
  });

  it('sin intradía, 1D y 5D retroceden más para que haya velas que dibujar', () => {
    expect(request('1D', false).query).toEqual({
      interval: '1d',
      from: '2026-11-27T00:00:00.000Z',
      limit: MAX_CANDLES,
    });
    expect(request('5D', false).query.from).toBe('2026-11-23T00:00:00.000Z');
    expect(request('1M', false).query.from).toBe('2026-11-01T00:00:00.000Z');
  });

  it('la alternativa pide las últimas velas de una sesión si el rango queda vacío', () => {
    expect(request('1D').fallback).toEqual({ interval: '5m', limit: 80 });
    expect(request('5D').fallback).toEqual({ interval: '15m', limit: 140 });
    expect(request('1M').fallback).toEqual({ interval: '1h', limit: 160 });
    expect(request('1A').fallback).toEqual({ interval: '1d', limit: LAST_CANDLES });
  });

  it('sin rango pide las últimas 500 velas del intervalo', () => {
    expect(buildCandlesRequest({ interval: '1m', range: null }, NOW)).toEqual({
      query: { interval: '1m', limit: LAST_CANDLES },
      visible: { lastCount: LAST_CANDLES },
    });
  });
});

describe('buildCandlesRequest con calentamiento de indicadores', () => {
  const nowMs = NOW.getTime();

  it('sin calentamiento (0) pide lo mismo que antes y todo es visible desde el from', () => {
    const request = buildCandlesRequest(rangeSelection('1A', true), NOW);
    expect(request.query).toEqual({
      interval: '1d',
      from: '2025-12-01T00:00:00.000Z',
      limit: MAX_CANDLES,
    });
    expect(request.visible).toEqual({ fromSeconds: Date.parse('2025-12-01T00:00:00.000Z') / 1000 });
    expect(buildCandlesRequest(rangeSelection('1A', true), NOW, 0)).toEqual(request);
  });

  it('con calentamiento retrocede el from y la parte visible sigue siendo el rango pedido', () => {
    const plain = buildCandlesRequest(rangeSelection('1A', true), NOW);
    const warm = buildCandlesRequest(rangeSelection('1A', true), NOW, 350);

    expect(warm.visible).toEqual(plain.visible);
    const visibleMs = (warm.visible.fromSeconds ?? 0) * 1000;
    const fromMs = Date.parse(warm.query.from ?? '');
    // 350 velas diarias, con el factor de fines de semana y festivos (1,6): 560 días.
    expect(visibleMs - fromMs).toBeGreaterThanOrEqual(560 * 86_400_000);
    expect(visibleMs - fromMs).toBeLessThan(562 * 86_400_000);
    // Las velas diarias siguen pidiéndose desde las 00:00 UTC.
    expect(warm.query.from).toMatch(/T00:00:00\.000Z$/);
    expect(warm.query.limit).toBe(MAX_CANDLES);
  });

  it('en intradía retrocede velas por intervalo por 6 (la noche y los fines de semana)', () => {
    const warm = buildCandlesRequest(rangeSelection('1D', true), NOW, 150);

    // 1D → 5m; la parte visible empieza ahora - 1 día
    expect(warm.visible).toEqual({ fromSeconds: (nowMs - 86_400_000) / 1000 });
    expect(warm.query.from).toBe(new Date(nowMs - 86_400_000 - 150 * 300 * 6 * 1000).toISOString());
  });

  it('YTD y rangos con from también se extienden; Máx no (ya trae todo el histórico)', () => {
    const ytd = buildCandlesRequest(rangeSelection('YTD', true), NOW, 60);
    expect(ytd.visible.fromSeconds).toBe(Date.parse('2026-01-01T00:00:00Z') / 1000);
    expect(Date.parse(ytd.query.from ?? '')).toBeLessThan(Date.parse('2026-01-01T00:00:00Z'));

    expect(buildCandlesRequest(rangeSelection('MAX', true), NOW, 800)).toEqual({
      query: { interval: '1M', limit: MAX_CANDLES },
      visible: {},
    });
  });

  it('sin rango amplía el límite: las últimas 500 visibles más el calentamiento (máx. 5000)', () => {
    expect(buildCandlesRequest({ interval: '1h', range: null }, NOW, 350)).toEqual({
      query: { interval: '1h', limit: 850 },
      visible: { lastCount: 500 },
    });
    expect(buildCandlesRequest({ interval: '1h', range: null }, NOW, 5000).query.limit).toBe(
      MAX_CANDLES,
    );
  });

  it('la alternativa (rango vacío) también lleva calentamiento y su parte visible', () => {
    const request = buildCandlesRequest(rangeSelection('1D', true), NOW, 150);

    expect(request.fallback).toEqual({ interval: '5m', limit: 80 + 150 });
    expect(request.fallbackVisible).toEqual({ lastCount: 80 });
  });
});

describe('intervalFitsRange', () => {
  it.each([
    ['1m', '1D', true],
    ['5m', '1D', true],
    ['4h', '1D', false],
    ['1d', '1D', false],
    ['1m', '5D', false],
    ['4h', '5D', true],
    ['1d', '5D', false],
    ['15m', '1M', true],
    ['5m', '1M', false],
    ['1d', '1M', true],
    ['1w', '1M', false],
    ['15m', '3M', false],
    ['30m', '3M', true],
    ['1w', '3M', true],
    ['1M', '6M', false],
    ['1M', '1A', true],
    ['1d', '5A', true],
    ['1w', '5A', true],
    ['1d', 'MAX', false],
    ['1w', 'MAX', true],
    ['1M', 'MAX', true],
  ] as const)('%s en %s: %s', (interval, range, expected) => {
    expect(intervalFitsRange(interval, range)).toBe(expected);
  });
});

describe('selectInterval', () => {
  it('mantiene el rango si el intervalo encaja', () => {
    expect(selectInterval({ interval: '5m', range: '1D' }, '15m')).toEqual({
      interval: '15m',
      range: '1D',
    });
    expect(selectInterval({ interval: '1d', range: '1A' }, '1w')).toEqual({
      interval: '1w',
      range: '1A',
    });
  });

  it('si no encaja, deja el rango y pide las últimas 500 velas', () => {
    expect(selectInterval({ interval: '5m', range: '1D' }, '1d')).toEqual({
      interval: '1d',
      range: null,
    });
    expect(selectInterval({ interval: '1d', range: '1A' }, '1m')).toEqual({
      interval: '1m',
      range: null,
    });
  });

  it('sin rango sigue sin rango', () => {
    expect(selectInterval({ interval: '1m', range: null }, '5m')).toEqual({
      interval: '5m',
      range: null,
    });
  });
});

describe('initialSelection', () => {
  it('sin intervalo guardado usa el rango por defecto', () => {
    expect(initialSelection({ defaultRange: '1A', intraday: true })).toEqual({
      interval: '1d',
      range: '1A',
    });
  });

  it('con un intervalo guardado que encaja mantiene el rango', () => {
    expect(initialSelection({ defaultRange: '1A', savedInterval: '1w', intraday: true })).toEqual({
      interval: '1w',
      range: '1A',
    });
  });

  it('con uno guardado que no encaja pide las últimas 500 velas de ese intervalo', () => {
    expect(initialSelection({ defaultRange: '1A', savedInterval: '5m', intraday: true })).toEqual({
      interval: '5m',
      range: null,
    });
  });

  it('ignora un intervalo intradía guardado si el instrumento no tiene intradía', () => {
    expect(initialSelection({ defaultRange: '1A', savedInterval: '5m', intraday: false })).toEqual({
      interval: '1d',
      range: '1A',
    });
  });
});

describe('isIntervalAvailable', () => {
  it('sin intradía solo quedan 1D, 1S y 1M', () => {
    const available = TIMEFRAMES.filter((interval) => isIntervalAvailable(interval, false));
    expect(available).toEqual(['1d', '1w', '1M']);
    expect(TIMEFRAMES.every((interval) => isIntervalAvailable(interval, true))).toBe(true);
  });
});
