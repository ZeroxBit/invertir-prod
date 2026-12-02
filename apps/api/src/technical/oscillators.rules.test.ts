import type { Candle, OscillatorRow } from '@invertir/shared';
import * as indicators from '@invertir/indicators';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HIGH_VOLATILITY, LOW_VOLATILITY, evaluateOscillators } from './oscillators';

/**
 * Reglas de cada oscilador en sus bordes. Los indicadores se SIMULAN para fijar exactamente el
 * último valor y el anterior (con los reales sería imposible clavar "= 30" o "%K = %D"); la
 * aritmética de los indicadores ya la prueba `@invertir/indicators`.
 */
vi.mock('@invertir/indicators', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@invertir/indicators')>();
  return {
    ...actual,
    rsi: vi.fn(),
    stochastic: vi.fn(),
    stochRsi: vi.fn(),
    macd: vi.fn(),
    adx: vi.fn(),
    atr: vi.fn(),
    williamsR: vi.fn(),
    cci: vi.fn(),
    roc: vi.fn(),
    ultimateOscillator: vi.fn(),
    bullBearPower: vi.fn(),
  };
});

type Series = (number | null)[];

/** Tres velas: las series simuladas son `[null, anterior, último]`. */
const CANDLES: Candle[] = Array.from({ length: 3 }, (_unused, i) => ({
  time: i * 86_400,
  open: 100,
  high: 101,
  low: 99,
  close: 100,
  volume: 1,
}));

/** Serie de tres puntos con el valor anterior y el último. */
const pair = (previous: number | null, last: number | null): Series => [null, previous, last];

/** Una serie neutra que no genera ninguna señal (para aislar el indicador que se prueba). */
const NEUTRAL: Series = [null, 50, 50];

function mockNeutral(): void {
  vi.mocked(indicators.rsi).mockReturnValue(NEUTRAL);
  vi.mocked(indicators.stochastic).mockReturnValue({ k: NEUTRAL, d: NEUTRAL });
  vi.mocked(indicators.stochRsi).mockReturnValue({ k: NEUTRAL, d: NEUTRAL });
  vi.mocked(indicators.macd).mockReturnValue({
    macd: pair(0, 0),
    signal: pair(0, 0),
    histogram: pair(0, 0),
  });
  vi.mocked(indicators.adx).mockReturnValue({
    adx: pair(10, 10),
    plusDi: pair(20, 20),
    minusDi: pair(20, 20),
  });
  vi.mocked(indicators.atr).mockReturnValue(pair(1, 1));
  vi.mocked(indicators.williamsR).mockReturnValue(pair(-50, -50));
  vi.mocked(indicators.cci).mockReturnValue(pair(0, 0));
  vi.mocked(indicators.roc).mockReturnValue(pair(0, 0));
  vi.mocked(indicators.ultimateOscillator).mockReturnValue(pair(50, 50));
  vi.mocked(indicators.bullBearPower).mockReturnValue({ bull: pair(0, 0), bear: pair(0, 0) });
}

const rowOf = (id: string, candles: Candle[] = CANDLES): OscillatorRow => {
  const row = evaluateOscillators(candles).find((candidate) => candidate.id === id);
  if (!row) throw new Error(`Falta la fila ${id}`);
  return row;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockNeutral();
});

describe('estructura de las filas', () => {
  it('son 11, en el orden de la tabla del plan, con su nombre y parámetros', () => {
    const rows = evaluateOscillators(CANDLES);

    expect(rows.map((row) => [row.id, row.name])).toEqual([
      ['rsi', 'RSI(14)'],
      ['stochastic', 'Estocástico(14,3,3)'],
      ['stoch_rsi', 'StochRSI(14,14,3,3)'],
      ['macd', 'MACD(12,26,9)'],
      ['adx', 'ADX(14)'],
      ['williams_r', 'Williams %R(14)'],
      ['cci', 'CCI(14)'],
      ['roc', 'ROC(10)'],
      ['ultimate_oscillator', 'Ultimate Oscillator(7,14,28)'],
      ['bull_bear_power', 'Bull/Bear Power(13)'],
      ['atr', 'ATR(14)'],
    ]);
  });

  it('sin velas devuelve una lista vacía', () => {
    expect(evaluateOscillators([])).toEqual([]);
  });

  it('llama a cada indicador con los parámetros del plan', () => {
    evaluateOscillators(CANDLES);

    expect(vi.mocked(indicators.rsi).mock.calls[0]?.[1]).toBe(14);
    expect(vi.mocked(indicators.stochastic).mock.calls[0]?.slice(3)).toEqual([14, 3, 3]);
    expect(vi.mocked(indicators.stochRsi).mock.calls[0]?.slice(1)).toEqual([14, 14, 3, 3]);
    expect(vi.mocked(indicators.macd).mock.calls[0]?.slice(1)).toEqual([12, 26, 9]);
    expect(vi.mocked(indicators.adx).mock.calls[0]?.[3]).toBe(14);
    expect(vi.mocked(indicators.williamsR).mock.calls[0]?.[3]).toBe(14);
    expect(vi.mocked(indicators.cci).mock.calls[0]?.[3]).toBe(14);
    expect(vi.mocked(indicators.roc).mock.calls[0]?.[1]).toBe(10);
    expect(vi.mocked(indicators.ultimateOscillator).mock.calls[0]?.slice(3)).toEqual([7, 14, 28]);
    expect(vi.mocked(indicators.bullBearPower).mock.calls[0]?.[3]).toBe(13);
    expect(vi.mocked(indicators.atr).mock.calls[0]?.[3]).toBe(14);
  });

  it('con todo neutro, todas las señales son Neutral salvo el ATR, que no da señal', () => {
    const rows = evaluateOscillators(CANDLES);

    expect(rows.filter((row) => row.id !== 'atr').map((row) => row.signal)).toEqual(
      Array(10).fill('neutral'),
    );
    expect(rows.find((row) => row.id === 'atr')?.signal).toBeNull();
  });
});

describe('RSI(14): < 30 y sube = compra; > 70 y baja = venta', () => {
  it.each([
    // [anterior, último, señal]
    [25, 29.9, 'buy'],
    [25, 30, 'neutral'], // 30 no es < 30
    [29, 29, 'neutral'], // no sube
    [30, 29.9, 'neutral'], // baja
    [10, 10.0001, 'buy'],
    [80, 70.1, 'sell'],
    [80, 70, 'neutral'], // 70 no es > 70
    [70.1, 70.1, 'neutral'], // no baja
    [60, 70.1, 'neutral'], // sube
    [50, 55, 'neutral'],
    [50, 50, 'neutral'],
  ] as const)('anterior %s y último %s: %s', (previous, last, expected) => {
    vi.mocked(indicators.rsi).mockReturnValue(pair(previous, last));

    expect(rowOf('rsi').signal).toBe(expected);
  });

  it.each([
    [70.1, 'Sobrecompra'],
    [99, 'Sobrecompra'],
    [70, undefined],
    [50, undefined],
    [30, undefined],
    [29.9, 'Sobreventa'],
    [1, 'Sobreventa'],
  ] as const)('con RSI %s la nota es %s', (last, note) => {
    vi.mocked(indicators.rsi).mockReturnValue(pair(50, last));

    expect(rowOf('rsi').note).toBe(note);
  });

  it('la nota no depende de la señal: sobrecompra sin bajar sigue marcada', () => {
    vi.mocked(indicators.rsi).mockReturnValue(pair(60, 75));

    expect(rowOf('rsi')).toMatchObject({ signal: 'neutral', note: 'Sobrecompra' });
  });

  it('sin valor: fila sin datos y sin nota', () => {
    vi.mocked(indicators.rsi).mockReturnValue(pair(null, null));

    expect(rowOf('rsi')).toEqual({ id: 'rsi', name: 'RSI(14)', value: null, signal: null });
  });

  it('con valor pero sin el anterior no se puede decir si sube o baja: sin señal', () => {
    vi.mocked(indicators.rsi).mockReturnValue(pair(null, 20));

    expect(rowOf('rsi')).toMatchObject({ value: 20, signal: null, note: 'Sobreventa' });
  });
});

describe.each([
  ['stochastic', 'Estocástico(14,3,3)', indicators.stochastic],
  ['stoch_rsi', 'StochRSI(14,14,3,3)', indicators.stochRsi],
] as const)('%s: %K < 20 y %K > %D = compra; %K > 80 y %K < %D = venta', (id, _name, indicator) => {
  const set = (k: number | null, d: number | null) =>
    vi.mocked(indicator as typeof indicators.stochastic).mockReturnValue({
      k: pair(50, k),
      d: pair(50, d),
    });

  it.each([
    // [%K, %D, señal]
    [19.9, 10, 'buy'],
    [20, 10, 'neutral'], // %K = 20 no es < 20
    [19.9, 19.9, 'neutral'], // %K = %D
    [19.9, 25, 'neutral'], // %K < %D
    [5, 4.9999, 'buy'],
    [80.1, 90, 'sell'],
    [80, 90, 'neutral'], // %K = 80 no es > 80
    [80.1, 80.1, 'neutral'], // %K = %D
    [90, 80, 'neutral'], // %K > %D
    [50, 40, 'neutral'],
    [50, 50, 'neutral'],
    [0, 0, 'neutral'],
    [100, 100, 'neutral'],
  ] as const)('%K %s y %D %s: %s', (k, d, expected) => {
    set(k, d);

    expect(rowOf(id).signal).toBe(expected);
    expect(rowOf(id).value).toBe(k);
  });

  it('sin %D (o sin %K) no hay señal', () => {
    set(10, null);
    expect(rowOf(id).signal).toBeNull();
    expect(rowOf(id).value).toBe(10);
    set(null, null);
    expect(rowOf(id)).toMatchObject({ value: null, signal: null });
  });
});

describe('MACD(12,26,9): MACD > señal = compra; MACD < señal = venta', () => {
  it.each([
    [0.5, 0.3, 'buy'],
    [0.3, 0.5, 'sell'],
    [0.3, 0.3, 'neutral'],
    [-0.1, -0.2, 'buy'],
    [-0.2, -0.1, 'sell'],
    [0, 0, 'neutral'],
    [0.0003, 0.0002, 'buy'], // escala de una divisa
  ] as const)('MACD %s y señal %s: %s', (line, signalLine, expected) => {
    vi.mocked(indicators.macd).mockReturnValue({
      macd: pair(0, line),
      signal: pair(0, signalLine),
      histogram: pair(0, line - signalLine),
    });

    expect(rowOf('macd').signal).toBe(expected);
    expect(rowOf('macd').value).toBe(line);
  });

  it('una diferencia de ruido numérico (1e-12) cuenta como igual: Neutral', () => {
    vi.mocked(indicators.macd).mockReturnValue({
      macd: pair(0, 1e-12),
      signal: pair(0, 0),
      histogram: pair(0, 1e-12),
    });

    expect(rowOf('macd').signal).toBe('neutral');
  });

  it('sin la línea de señal no hay señal', () => {
    vi.mocked(indicators.macd).mockReturnValue({
      macd: pair(0, 0.5),
      signal: pair(null, null),
      histogram: pair(null, null),
    });

    expect(rowOf('macd')).toMatchObject({ value: 0.5, signal: null });
  });
});

describe('ADX(14): ADX > 20 y +DI > −DI = compra; ADX > 20 y −DI > +DI = venta', () => {
  it.each([
    // [ADX, +DI, −DI, señal]
    [20.1, 30, 10, 'buy'],
    [20, 30, 10, 'neutral'], // ADX = 20 no es > 20
    [19.9, 30, 10, 'neutral'],
    [25, 10, 30, 'sell'],
    [20, 10, 30, 'neutral'], // ADX = 20
    [25, 20, 20, 'neutral'], // +DI = −DI
    [60, 25.0001, 25, 'buy'],
    [60, 25, 25.0001, 'sell'],
    [5, 40, 10, 'neutral'], // sin tendencia
  ] as const)('ADX %s, +DI %s, −DI %s: %s', (strength, plus, minus, expected) => {
    vi.mocked(indicators.adx).mockReturnValue({
      adx: pair(10, strength),
      plusDi: pair(10, plus),
      minusDi: pair(10, minus),
    });

    expect(rowOf('adx').signal).toBe(expected);
    expect(rowOf('adx').value).toBe(strength);
  });

  it('sin ADX (o sin las líneas DI) no hay señal', () => {
    vi.mocked(indicators.adx).mockReturnValue({
      adx: pair(null, null),
      plusDi: pair(20, 20),
      minusDi: pair(10, 10),
    });
    expect(rowOf('adx')).toMatchObject({ value: null, signal: null });
    vi.mocked(indicators.adx).mockReturnValue({
      adx: pair(25, 25),
      plusDi: pair(null, null),
      minusDi: pair(10, 10),
    });
    expect(rowOf('adx').signal).toBeNull();
  });
});

type Verdict = 'buy' | 'sell' | 'neutral';
type MomentumCase = readonly [previous: number, last: number, expected: Verdict];

interface MomentumSuite {
  id: string;
  title: string;
  mock: () => unknown;
  cases: readonly MomentumCase[];
}

describe('osciladores con zona extrema y dirección', () => {
  const suites: readonly MomentumSuite[] = [
    {
      id: 'williams_r',
      title: 'Williams %R(14): < −80 y sube = compra; > −20 y baja = venta',
      mock: () => indicators.williamsR,
      cases: [
        // [anterior, último, señal]
        [-95, -80.1, 'buy'],
        [-95, -80, 'neutral'],
        [-80.1, -90, 'neutral'],
        [-90, -90, 'neutral'],
        [-10, -19.9, 'sell'],
        [-10, -20, 'neutral'],
        [-30, -19.9, 'neutral'],
        [-19.9, -19.9, 'neutral'],
        [-50, -50, 'neutral'],
        [-100, -99, 'buy'],
        [0, -5, 'sell'],
      ],
    },
    {
      id: 'cci',
      title: 'CCI(14): < −100 y sube = compra; > 100 y baja = venta',
      mock: () => indicators.cci,
      cases: [
        [-150, -100.1, 'buy'],
        [-150, -100, 'neutral'],
        [-100.1, -120, 'neutral'],
        [-120, -120, 'neutral'],
        [150, 100.1, 'sell'],
        [150, 100, 'neutral'],
        [90, 100.1, 'neutral'],
        [100.1, 100.1, 'neutral'],
        [0, 0, 'neutral'],
        [-300, -250, 'buy'],
        [300, 250, 'sell'],
      ],
    },
    {
      id: 'roc',
      title: 'ROC(10): > 0 y sube = compra; < 0 y baja = venta',
      mock: () => indicators.roc,
      cases: [
        [0, 0.1, 'buy'],
        [-1, 0.0001, 'buy'],
        [0, 0, 'neutral'],
        [1, 0.5, 'neutral'],
        [0.5, 0.5, 'neutral'],
        [0, -0.1, 'sell'],
        [1, -0.0001, 'sell'],
        [-1, -0.5, 'neutral'],
        [-0.5, -0.5, 'neutral'],
        [5, 6, 'buy'],
        [-5, -6, 'sell'],
      ],
    },
  ];

  describe.each(suites)('$title', ({ id, mock, cases }) => {
    const set = (series: Series) =>
      vi.mocked(mock() as typeof indicators.cci).mockReturnValue(series);

    it.each(cases)('anterior %s y último %s: %s', (previous, last, expected) => {
      set(pair(previous, last));

      expect(rowOf(id).signal).toBe(expected);
      expect(rowOf(id).value).toBe(last);
    });

    it('sin valor o sin el anterior no hay señal', () => {
      set(pair(null, null));
      expect(rowOf(id)).toMatchObject({ value: null, signal: null });
      set(pair(null, 5));
      expect(rowOf(id).signal).toBeNull();
    });
  });
});

describe('Ultimate Oscillator(7,14,28): > 70 = compra; < 30 = venta', () => {
  it.each([
    [70.1, 'buy'],
    [70, 'neutral'],
    [100, 'buy'],
    [29.9, 'sell'],
    [30, 'neutral'],
    [0, 'sell'],
    [50, 'neutral'],
  ] as const)('valor %s: %s', (value, expected) => {
    vi.mocked(indicators.ultimateOscillator).mockReturnValue(pair(50, value));

    expect(rowOf('ultimate_oscillator').signal).toBe(expected);
  });

  it('no depende de la dirección', () => {
    vi.mocked(indicators.ultimateOscillator).mockReturnValue(pair(90, 75));
    expect(rowOf('ultimate_oscillator').signal).toBe('buy');
  });

  it('sin valor no hay señal', () => {
    vi.mocked(indicators.ultimateOscillator).mockReturnValue(pair(null, null));
    expect(rowOf('ultimate_oscillator')).toMatchObject({ value: null, signal: null });
  });
});

describe('Bull/Bear Power(13): bull + bear > 0 y sube = compra; < 0 y baja = venta', () => {
  const set = (previous: [number, number], last: [number, number]) =>
    vi.mocked(indicators.bullBearPower).mockReturnValue({
      bull: [null, previous[0], last[0]],
      bear: [null, previous[1], last[1]],
    });

  it.each([
    // [bull anterior, bear anterior, bull, bear, señal]: suma anterior → suma actual
    [0, 0, 1, 0.5, 'buy'], // 0 → 1,5: positiva y sube
    [2, 0, 1, 0.5, 'neutral'], // 2 → 1,5: positiva pero baja
    [1.5, 0, 1, 0.5, 'neutral'], // 1,5 → 1,5: positiva pero no sube
    [1, 1, 3, -1, 'neutral'], // 2 → 2: positiva pero no sube
    [0, 0, 0, 0, 'neutral'], // 0 → 0: suma cero
    [1, 0, 0.5, -0.5, 'neutral'], // 1 → 0: suma cero
    [0, 0, -1, -0.5, 'sell'], // 0 → −1,5: negativa y baja
    [-2, 0, -1, -0.5, 'neutral'], // −2 → −1,5: negativa pero sube
    [-1.5, 0, -1, -0.5, 'neutral'], // −1,5 → −1,5: negativa pero no baja
  ] as const)('bull %s y bear %s → bull %s y bear %s: %s', (pb, pbear, b, bear, expected) => {
    set([pb, pbear], [b, bear]);

    expect(rowOf('bull_bear_power').signal).toBe(expected);
  });

  it('el valor es la suma de bull y bear', () => {
    set([0, 0], [2.5, -0.75]);

    expect(rowOf('bull_bear_power').value).toBe(1.75);
  });

  it('sin datos no hay señal', () => {
    vi.mocked(indicators.bullBearPower).mockReturnValue({
      bull: pair(null, null),
      bear: pair(null, null),
    });
    expect(rowOf('bull_bear_power')).toMatchObject({ value: null, signal: null });
    vi.mocked(indicators.bullBearPower).mockReturnValue({
      bull: pair(null, 1),
      bear: pair(null, 1),
    });
    expect(rowOf('bull_bear_power').signal).toBeNull();
  });
});

describe('ATR(14): sin señal; nota según su media de 50 sesiones', () => {
  /** Las series simuladas tienen una entrada por vela: se necesitan tantas velas como valores. */
  const withCandles = (values: Series): OscillatorRow => {
    vi.mocked(indicators.atr).mockReturnValue(values);
    return rowOf(
      'atr',
      values.map(() => CANDLES[0] as Candle),
    );
  };

  /** `count` valores: todos iguales a `others` salvo el último. */
  const series = (others: number, last: number, count = 60): Series => [
    ...Array<number | null>(count - 1).fill(others),
    last,
  ];

  it('nunca da señal, ni compra ni venta ni neutral', () => {
    expect(withCandles(series(1, 5)).signal).toBeNull();
  });

  it('"Volatilidad alta" si el último valor supera la media de las últimas 50 sesiones', () => {
    // media = (49 × 1 + 2) / 50 = 1,02 < 2
    expect(withCandles(series(1, 2))).toMatchObject({ value: 2, note: HIGH_VOLATILITY });
    expect(HIGH_VOLATILITY).toBe('Volatilidad alta');
  });

  it('"Volatilidad baja" si no la supera', () => {
    expect(withCandles(series(1, 0.5)).note).toBe(LOW_VOLATILITY);
    expect(LOW_VOLATILITY).toBe('Volatilidad baja');
  });

  it('un ATR igual a su media es "baja" (no la supera)', () => {
    expect(withCandles(Array(60).fill(2)).note).toBe(LOW_VOLATILITY);
  });

  it('la media usa solo las 50 últimas sesiones, no todo el histórico', () => {
    // 10 valores enormes al principio (fuera de las 50 últimas) no influyen: media = 1,02.
    expect(withCandles([...Array(10).fill(1000), ...series(1, 2, 50)]).note).toBe(HIGH_VOLATILITY);
  });

  it('con exactamente 50 valores válidos ya hay nota; con 49 no', () => {
    expect(withCandles([null, null, ...series(1, 2, 50)]).note).toBe(HIGH_VOLATILITY);
    expect(withCandles([null, null, ...series(1, 2, 49)]).note).toBeUndefined();
  });

  it('los valores nulos del arranque no cuentan para la media', () => {
    expect(withCandles([...Array(14).fill(null), ...series(1, 2, 50)]).note).toBe(HIGH_VOLATILITY);
  });

  it('sin valor no hay nota', () => {
    vi.mocked(indicators.atr).mockReturnValue(pair(null, null));

    expect(rowOf('atr')).toEqual({ id: 'atr', name: 'ATR(14)', value: null, signal: null });
  });
});

describe('redondeo: solo en la respuesta', () => {
  it('los osciladores acotados se redondean a 4 decimales', () => {
    vi.mocked(indicators.rsi).mockReturnValue(pair(50, 55.123456789));

    expect(rowOf('rsi').value).toBe(55.1235);
  });

  it('los valores en la escala del precio (MACD, ATR) conservan 6 decimales', () => {
    vi.mocked(indicators.macd).mockReturnValue({
      macd: pair(0, 0.000123456789),
      signal: pair(0, 0.00005),
      histogram: pair(0, 0),
    });
    vi.mocked(indicators.atr).mockReturnValue(pair(1, 0.0012345678));

    expect(rowOf('macd').value).toBe(0.000123);
    expect(rowOf('atr').value).toBe(0.001235);
  });

  it('la señal sale del valor exacto, no del redondeado', () => {
    // 29,99996 se redondea a 30 (que NO es < 30), pero el valor exacto sí es < 30 y sube.
    vi.mocked(indicators.rsi).mockReturnValue(pair(25, 29.99996));

    expect(rowOf('rsi')).toMatchObject({ value: 30, signal: 'buy', note: 'Sobreventa' });
  });
});
