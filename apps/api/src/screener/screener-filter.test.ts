import {
  SCREENER_MAX_ROWS,
  defaultScreenerQuery,
  parseScreenerParams,
  type ScreenerQuery,
  type ScreenerRow,
} from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { distinctSorted, filterScreenerRows } from './screener-filter';

const row = (symbol: string, overrides: Partial<ScreenerRow> = {}): ScreenerRow => ({
  symbol,
  name: `${symbol} Inc.`,
  type: 'stock',
  exchange: 'NASDAQ',
  currency: 'USD',
  price: 100,
  changePercent: 1,
  volume: 1_000_000,
  quotedAt: '2026-12-10T21:00:00.000Z',
  stale: false,
  dailyOnly: false,
  marketCap: 10_000_000_000,
  pe: 20,
  dividendYield: 1,
  industry: 'Technology',
  rsi: 50,
  sma50: 95,
  sma200: 90,
  aboveSma50: true,
  aboveSma200: true,
  high52w: 120,
  low52w: 80,
  distanceFromHigh: -16.67,
  perf1m: 2,
  perf3m: 5,
  perf1y: 10,
  sparkline: [],
  mine: false,
  ...overrides,
});

/** Una consulta como la de la URL de la web. */
const query = (search: string): ScreenerQuery => {
  const parsed = parseScreenerParams(new URLSearchParams(search));
  expect(parsed.errors).toEqual([]);
  return parsed.query;
};

const symbols = (rows: readonly ScreenerRow[]) => rows.map((candidate) => candidate.symbol);

describe('filterScreenerRows: sin filtros', () => {
  it('devuelve todo, ordenado por capitalización de mayor a menor, con los vacíos al final', () => {
    const outcome = filterScreenerRows(
      [
        row('SMALL', { marketCap: 1_000 }),
        row('NOCAP', { marketCap: null }),
        row('BIG', { marketCap: 5_000 }),
      ],
      defaultScreenerQuery(),
    );
    expect(symbols(outcome.rows)).toEqual(['BIG', 'SMALL', 'NOCAP']);
    expect(outcome).toMatchObject({ matched: 3, missingData: 0, truncated: false });
  });

  it('un universo vacío da una respuesta vacía', () => {
    expect(filterScreenerRows([], defaultScreenerQuery())).toEqual({
      rows: [],
      truncated: false,
      matched: 0,
      missingData: 0,
    });
  });

  it('un valor sin datos (solo símbolo y nombre) entra si no hay filtros', () => {
    const empty = row('EMPTY', {
      price: null,
      marketCap: null,
      pe: null,
      rsi: null,
      industry: null,
      aboveSma50: null,
    });
    expect(symbols(filterScreenerRows([empty], defaultScreenerQuery()).rows)).toEqual(['EMPTY']);
  });
});

describe('filterScreenerRows: tipo, bolsa, industria y mis valores', () => {
  const universe = [
    row('AAA', { type: 'stock', exchange: 'NYSE', industry: 'Banks' }),
    row('BBB', { type: 'etf', exchange: 'NYSE ARCA', industry: null }),
    row('CCC', { type: 'stock', exchange: 'NASDAQ', industry: 'Technology', mine: true }),
    row('DDD', { type: 'etf', exchange: 'LSE', industry: null, mine: true }),
  ];

  it('tipo: solo acciones o solo ETF', () => {
    expect(symbols(filterScreenerRows(universe, query('tipo=accion&orden=simbolo')).rows)).toEqual([
      'AAA',
      'CCC',
    ]);
    expect(symbols(filterScreenerRows(universe, query('tipo=etf&orden=simbolo')).rows)).toEqual([
      'BBB',
      'DDD',
    ]);
  });

  it('los dos tipos a la vez equivalen a ninguno', () => {
    expect(filterScreenerRows(universe, query('tipo=accion&tipo=etf')).matched).toBe(4);
  });

  it('bolsa: una o varias, con el nombre tal cual', () => {
    expect(symbols(filterScreenerRows(universe, query('bolsa=NYSE&orden=simbolo')).rows)).toEqual([
      'AAA',
    ]);
    expect(
      symbols(filterScreenerRows(universe, query('bolsa=NYSE&bolsa=LSE&orden=simbolo')).rows),
    ).toEqual(['AAA', 'DDD']);
  });

  it('industria: exacta; un valor sin industria queda fuera y cuenta como dato que falta', () => {
    const outcome = filterScreenerRows(universe, query('industria=Technology'));
    expect(symbols(outcome.rows)).toEqual(['CCC']);
    // BBB y DDD no tienen industria: les falta el dato. AAA tiene otra: está fuera.
    expect(outcome.missingData).toBe(2);
  });

  it('mis valores: solo los marcados', () => {
    expect(symbols(filterScreenerRows(universe, query('ver=mios&orden=simbolo')).rows)).toEqual([
      'CCC',
      'DDD',
    ]);
  });

  it('el tipo, la bolsa y mis valores nunca dan datos que faltan (toda fila los tiene)', () => {
    const outcome = filterScreenerRows(
      [row('X', { price: null, marketCap: null, industry: null, aboveSma50: null })],
      query('tipo=etf&bolsa=LSE&ver=mios'),
    );
    expect(outcome).toMatchObject({ matched: 0, missingData: 0 });
  });
});

describe('filterScreenerRows: rangos', () => {
  const universe = [
    row('LOW', { pe: 5, rsi: 25, changePercent: -3, perf1m: -10, volume: 100, dividendYield: 0 }),
    row('MID', { pe: 15, rsi: 50, changePercent: 0, perf1m: 0, volume: 10_000, dividendYield: 2 }),
    row('HIGH', {
      pe: 40,
      rsi: 80,
      changePercent: 4,
      perf1m: 15,
      volume: 1_000_000,
      dividendYield: 5,
    }),
    row('NODATA', {
      pe: null,
      rsi: null,
      changePercent: null,
      perf1m: null,
      volume: null,
      dividendYield: null,
    }),
  ];
  const run = (search: string) => filterScreenerRows(universe, query(`${search}&orden=simbolo`));

  it('mínimo y máximo, con los extremos incluidos', () => {
    expect(symbols(run('pe_min=15&pe_max=40').rows)).toEqual(['HIGH', 'MID']);
    expect(symbols(run('pe_min=15.0001').rows)).toEqual(['HIGH']);
    expect(symbols(run('pe_max=5').rows)).toEqual(['LOW']);
  });

  it('un rango de un solo extremo', () => {
    expect(symbols(run('rsi_max=30').rows)).toEqual(['LOW']);
    expect(symbols(run('rsi_min=70').rows)).toEqual(['HIGH']);
  });

  it('el rendimiento por dividendo, el cambio, el volumen y el rendimiento a 1 mes', () => {
    expect(symbols(run('div_min=2').rows)).toEqual(['HIGH', 'MID']);
    expect(symbols(run('cambio_min=0&cambio_max=0').rows)).toEqual(['MID']);
    expect(symbols(run('vol_min=10000&vol_max=100000').rows)).toEqual(['MID']);
    expect(symbols(run('r1m_min=-10&r1m_max=0').rows)).toEqual(['LOW', 'MID']);
  });

  it('el cero cuenta como dato (no como vacío)', () => {
    expect(symbols(run('div_max=0').rows)).toEqual(['LOW']);
  });

  it('la capitalización de la URL va en millones y la de la fila en dólares', () => {
    const caps = [
      row('S', { marketCap: 5_000_000_000 }),
      row('M', { marketCap: 10_000_000_000 }),
      row('L', { marketCap: 20_000_000_000 }),
    ];
    // 10000 millones = 10 mil millones de USD.
    expect(symbols(filterScreenerRows(caps, query('cap_min=10000&orden=simbolo')).rows)).toEqual([
      'L',
      'M',
    ]);
  });

  it('el dato que falta deja fuera y se cuenta aparte', () => {
    const outcome = run('pe_min=10');
    expect(symbols(outcome.rows)).toEqual(['HIGH', 'MID']);
    expect(outcome.matched).toBe(2);
    expect(outcome.missingData).toBe(1); // NODATA
  });

  it('un valor que además incumple otro filtro no cuenta como dato que falta', () => {
    // NODATA no tiene P/E (falta) y tampoco cumple tipo=etf (es una acción): fuera, sin contarse.
    const outcome = filterScreenerRows(universe, query('pe_min=10&tipo=etf'));
    expect(outcome).toMatchObject({ matched: 0, missingData: 0 });
  });

  it('un valor al que le faltan datos de dos filtros cuenta una sola vez', () => {
    const outcome = run('pe_min=10&rsi_min=10');
    expect(outcome.missingData).toBe(1);
  });

  it('un valor con un dato presente que incumple y otro que falta está fuera, no «sin datos»', () => {
    const partial = row('PARTIAL', { pe: 1, rsi: null });
    const outcome = filterScreenerRows([partial], query('pe_min=10&rsi_min=10'));
    expect(outcome).toMatchObject({ matched: 0, missingData: 0 });
  });

  it('los números que no son finitos cuentan como dato que falta', () => {
    const outcome = filterScreenerRows([row('NAN', { pe: Number.NaN })], query('pe_min=1'));
    expect(outcome).toMatchObject({ matched: 0, missingData: 1 });
  });

  it('combina todos los rangos con Y', () => {
    expect(symbols(run('pe_min=10&rsi_min=40&rsi_max=60&r1m_min=-5').rows)).toEqual(['MID']);
  });
});

describe('filterScreenerRows: distancia al máximo de 52 semanas (maximo)', () => {
  const universe = [
    row('TOP', { distanceFromHigh: 0 }),
    row('NEAR', { distanceFromHigh: -2.5 }),
    row('EDGE', { distanceFromHigh: -5 }),
    row('FAR', { distanceFromHigh: -40 }),
    row('NOHIGH', { distanceFromHigh: null }),
  ];
  const run = (search: string) => filterScreenerRows(universe, query(`${search}&orden=simbolo`));

  it('«cerca de máximos» (maximo_min=-5): a menos del 5 % del máximo, con el -5 incluido', () => {
    expect(symbols(run('maximo_min=-5').rows)).toEqual(['EDGE', 'NEAR', 'TOP']);
  });

  it('el 0 (en el máximo) es un dato, no un vacío: maximo_max=0 deja a todos los que tienen dato', () => {
    expect(symbols(run('maximo_max=0').rows)).toEqual(['EDGE', 'FAR', 'NEAR', 'TOP']);
    expect(symbols(run('maximo_min=0').rows)).toEqual(['TOP']);
  });

  it('un rango de los dos extremos, o solo el máximo: los que están lejos', () => {
    expect(symbols(run('maximo_min=-10&maximo_max=-2').rows)).toEqual(['EDGE', 'NEAR']);
    expect(symbols(run('maximo_max=-10').rows)).toEqual(['FAR']);
  });

  it('el que no tiene el dato (sin precio o sin velas) queda fuera y cuenta en missingData', () => {
    const outcome = run('maximo_min=-5');
    expect(outcome).toMatchObject({ matched: 3, missingData: 1 });
  });

  it('se combina con los demás filtros y con el orden por el mismo campo', () => {
    const outcome = filterScreenerRows(
      [
        row('A', { distanceFromHigh: -1, rsi: 70 }),
        row('B', { distanceFromHigh: -3, rsi: 40 }),
        row('C', { distanceFromHigh: -2, rsi: 45 }),
        row('D', { distanceFromHigh: -30, rsi: 45 }),
      ],
      query('maximo_min=-5&rsi_max=50&orden=maximo'),
    );
    // De más cerca del máximo a más lejos: C (-2) antes que B (-3); A no cumple el RSI y D, la distancia.
    expect(symbols(outcome.rows)).toEqual(['C', 'B']);
    expect(outcome).toMatchObject({ matched: 2, missingData: 0 });
  });
});

describe('filterScreenerRows: medias móviles', () => {
  const universe = [
    row('UP', { aboveSma50: true, aboveSma200: true }),
    row('DOWN', { aboveSma50: false, aboveSma200: false }),
    row('MIXED', { aboveSma50: true, aboveSma200: false }),
    row('NOAVG', { aboveSma50: null, aboveSma200: null }),
  ];
  const run = (search: string) => filterScreenerRows(universe, query(`${search}&orden=simbolo`));

  it('por encima y por debajo de la media de 50', () => {
    expect(symbols(run('sma50=encima').rows)).toEqual(['MIXED', 'UP']);
    expect(symbols(run('sma50=debajo').rows)).toEqual(['DOWN']);
  });

  it('por encima y por debajo de la media de 200', () => {
    expect(symbols(run('sma200=encima').rows)).toEqual(['UP']);
    expect(symbols(run('sma200=debajo').rows)).toEqual(['DOWN', 'MIXED']);
  });

  it('las dos a la vez se combinan con Y', () => {
    expect(symbols(run('sma50=encima&sma200=debajo').rows)).toEqual(['MIXED']);
  });

  it('sin media (pocas velas) queda fuera y cuenta como dato que falta', () => {
    expect(run('sma50=encima').missingData).toBe(1);
    expect(run('sma50=encima&sma200=debajo').missingData).toBe(1);
  });
});

describe('filterScreenerRows: orden', () => {
  const universe = [
    row('B', { pe: 30, name: 'beta' }),
    row('A', { pe: 10, name: 'Alfa' }),
    row('C', { pe: null, name: 'Gamma' }),
    row('D', { pe: 20, name: 'delta' }),
  ];

  it('por un campo en su dirección por defecto (mayor a menor)', () => {
    expect(symbols(filterScreenerRows(universe, query('orden=pe')).rows)).toEqual([
      'B',
      'D',
      'A',
      'C',
    ]);
  });

  it('en la dirección contraria; los vacíos siguen al final', () => {
    expect(symbols(filterScreenerRows(universe, query('orden=pe&dir=asc')).rows)).toEqual([
      'A',
      'D',
      'B',
      'C',
    ]);
  });

  it('por texto, sin distinguir mayúsculas', () => {
    expect(symbols(filterScreenerRows(universe, query('orden=nombre')).rows)).toEqual([
      'A',
      'B',
      'D',
      'C',
    ]);
  });

  it('los empates se desempatan por símbolo, de la A a la Z, aunque el orden sea descendente', () => {
    const ties = [row('Z', { pe: 1 }), row('A', { pe: 1 }), row('M', { pe: 1 })];
    expect(symbols(filterScreenerRows(ties, query('orden=pe&dir=desc')).rows)).toEqual([
      'A',
      'M',
      'Z',
    ]);
  });

  it('el orden se aplica tras filtrar', () => {
    expect(symbols(filterScreenerRows(universe, query('pe_min=15&orden=pe&dir=asc')).rows)).toEqual(
      ['D', 'B'],
    );
  });

  it('no modifica el universo que recibe', () => {
    const copy = [...universe];
    filterScreenerRows(universe, query('orden=pe'));
    expect(universe).toEqual(copy);
  });
});

describe('filterScreenerRows: tope de filas', () => {
  const many = Array.from({ length: SCREENER_MAX_ROWS + 5 }, (_unused, index) =>
    row(`S${String(index).padStart(4, '0')}`, { marketCap: 1_000 + index }),
  );

  it('devuelve como mucho SCREENER_MAX_ROWS filas, las primeras del orden, y lo marca', () => {
    const outcome = filterScreenerRows(many, defaultScreenerQuery());
    expect(outcome.rows).toHaveLength(SCREENER_MAX_ROWS);
    expect(outcome.truncated).toBe(true);
    expect(outcome.matched).toBe(SCREENER_MAX_ROWS + 5);
    // Mayor capitalización primero: se recortan las últimas.
    expect(outcome.rows[0]?.symbol).toBe(`S${String(SCREENER_MAX_ROWS + 4).padStart(4, '0')}`);
  });

  it('con exactamente el tope no se marca como recortado', () => {
    const outcome = filterScreenerRows(many.slice(0, SCREENER_MAX_ROWS), defaultScreenerQuery());
    expect(outcome).toMatchObject({ truncated: false, matched: SCREENER_MAX_ROWS });
  });

  it('el tope se puede cambiar (para probar sin 500 filas)', () => {
    const outcome = filterScreenerRows(many, defaultScreenerQuery(), 3);
    expect(outcome.rows).toHaveLength(3);
    expect(outcome).toMatchObject({ truncated: true, matched: SCREENER_MAX_ROWS + 5 });
  });

  it('los que faltan por datos no cuentan en matched aunque se recorten', () => {
    const outcome = filterScreenerRows([...many, row('NOPE', { pe: null })], query('pe_min=1'), 3);
    expect(outcome.missingData).toBe(1);
    expect(outcome.matched).toBe(SCREENER_MAX_ROWS + 5);
  });
});

describe('distinctSorted', () => {
  it('valores distintos, ordenados, sin los null', () => {
    expect(distinctSorted(['NYSE', 'NASDAQ', null, 'NYSE', 'LSE', 'NYSE ARCA'])).toEqual([
      'LSE',
      'NASDAQ',
      'NYSE',
      'NYSE ARCA',
    ]);
    expect(distinctSorted([])).toEqual([]);
    expect(distinctSorted([null])).toEqual([]);
  });
});
