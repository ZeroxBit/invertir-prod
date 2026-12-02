import { describe, expect, it } from 'vitest';
import type { PlacedCandle } from '../time-zone';
import type { OutputLine } from './compute';
import { buildPoints, histogramColor, lineColor, pointAt, type LineColors } from './series-data';

const COLORS: LineColors = {
  primary: '#7c3aed',
  secondary: '#0e7490',
  positive: '#00aa00',
  negative: '#aa0000',
};

const PLACED: PlacedCandle[] = [
  { time: 1000, index: 0 },
  { time: 1300, index: 1 },
  { time: 1600, index: 2 },
  { time: 1900, index: 3 },
];

const line = (values: (number | null)[], over: Partial<OutputLine> = {}): OutputLine => ({
  key: 'value',
  label: '',
  role: 'primary',
  shape: 'line',
  values,
  ...over,
});

describe('buildPoints', () => {
  it('un punto por vela colocada, con su tiempo y su valor', () => {
    expect(buildPoints(line([1, 2, 3, 4]), PLACED, COLORS)).toEqual([
      { time: 1000, value: 1 },
      { time: 1300, value: 2 },
      { time: 1600, value: 3 },
      { time: 1900, value: 4 },
    ]);
  });

  it('un null es un hueco (solo el tiempo): nunca un 0 falso', () => {
    const points = buildPoints(line([null, null, 3, null]), PLACED, COLORS);

    expect(points).toEqual([
      { time: 1000 },
      { time: 1300 },
      { time: 1600, value: 3 },
      { time: 1900 },
    ]);
    expect(points.every((point) => !('value' in point) || point.value !== 0)).toBe(true);
    expect(Object.keys(points[0] ?? {})).toEqual(['time']);
  });

  it('un valor no finito o ausente también es un hueco', () => {
    const points = buildPoints(
      line([Number.NaN, Number.POSITIVE_INFINITY, undefined as never, 5]),
      PLACED,
      COLORS,
    );
    expect(points.map((point) => 'value' in point)).toEqual([false, false, false, true]);
  });

  it('usa el índice de la vela, no la posición: las velas descartadas (hora repetida) no desalinean', () => {
    // La vela 1 se descartó al colocar: los puntos siguen enlazados a su vela real.
    const placed: PlacedCandle[] = [
      { time: 1000, index: 0 },
      { time: 1600, index: 2 },
    ];
    expect(buildPoints(line([10, 20, 30]), placed, COLORS)).toEqual([
      { time: 1000, value: 10 },
      { time: 1600, value: 30 },
    ]);
  });

  it('sin velas colocadas, sin puntos', () => {
    expect(buildPoints(line([1, 2]), [], COLORS)).toEqual([]);
  });
});

describe('histograma con signo (MACD)', () => {
  const macdHistogram = (values: (number | null)[]) =>
    line(values, { role: 'histogram', shape: 'histogram', key: 'histogram' });

  it('verde si es positiva y rojo si es negativa', () => {
    const [positive, negative] = buildPoints(
      macdHistogram([null, 1.5, -1.5, 2]),
      PLACED,
      COLORS,
    ).slice(1, 3);

    expect(positive?.color).toContain('rgba(0, 170, 0');
    expect(negative?.color).toContain('rgba(170, 0, 0');
  });

  it('más intenso si la barra crece en valor absoluto y más pálido si se acorta', () => {
    expect(histogramColor(2, 1, '#00aa00', '#aa0000')).toBe('rgba(0, 170, 0, 0.9)');
    expect(histogramColor(1, 2, '#00aa00', '#aa0000')).toBe('rgba(0, 170, 0, 0.45)');
    expect(histogramColor(-2, -1, '#00aa00', '#aa0000')).toBe('rgba(170, 0, 0, 0.9)');
    expect(histogramColor(-1, -2, '#00aa00', '#aa0000')).toBe('rgba(170, 0, 0, 0.45)');
    // Sin barra anterior, intensa.
    expect(histogramColor(1, null, '#00aa00', '#aa0000')).toBe('rgba(0, 170, 0, 0.9)');
  });

  it('el cero cuenta como positivo', () => {
    expect(histogramColor(0, 0, '#00aa00', '#aa0000')).toContain('rgba(0, 170, 0');
  });

  it('un hueco del histograma no lleva color', () => {
    expect(buildPoints(macdHistogram([null, 1, 2, 3]), PLACED, COLORS)[0]).toEqual({ time: 1000 });
  });
});

describe('histograma de un solo signo (Bull/Bear Power)', () => {
  it('el alcista va en verde y el bajista en rojo', () => {
    const bull = pointAt(line([5], { role: 'positive', shape: 'histogram' }), PLACED[0]!, COLORS);
    const bear = pointAt(line([-5], { role: 'negative', shape: 'histogram' }), PLACED[0]!, COLORS);

    expect(bull.color).toContain('rgba(0, 170, 0');
    expect(bear.color).toContain('rgba(170, 0, 0');
  });
});

describe('lineColor', () => {
  it('cada papel tiene su color', () => {
    expect(lineColor(line([]), COLORS)).toBe(COLORS.primary);
    expect(lineColor(line([], { role: 'secondary' }), COLORS)).toBe(COLORS.secondary);
    expect(lineColor(line([], { role: 'positive' }), COLORS)).toBe(COLORS.positive);
    expect(lineColor(line([], { role: 'negative' }), COLORS)).toBe(COLORS.negative);
  });
});
