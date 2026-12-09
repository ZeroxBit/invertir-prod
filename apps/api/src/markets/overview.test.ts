import { MOVERS_LIMIT, OVERVIEW_SECTION_TITLES, type InstrumentType } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { buildMovers, buildOverview, sectionOf } from './overview';
import type { OverviewRow } from './markets.types';

const NOW = new Date('2026-12-01T15:00:00.000Z');
const QUOTED_AT = new Date('2026-12-01T14:59:00.000Z');

interface RowOptions {
  type?: InstrumentType;
  changePercent?: number;
  volume?: number;
  closes?: number[];
  noQuote?: boolean;
}

function row(symbol: string, options: RowOptions = {}): OverviewRow {
  const {
    type = 'stock',
    changePercent = 0,
    volume = 1000,
    closes = [],
    noQuote = false,
  } = options;
  return {
    instrument: { symbol, name: `${symbol} Inc.`, exchange: 'NASDAQ', type, currency: 'USD' },
    quote: noQuote
      ? null
      : {
          price: 100,
          change: changePercent,
          changePercent,
          volume,
          previousClose: 99,
          dayHigh: 101,
          dayLow: 98,
          quotedAt: QUOTED_AT,
        },
    closes,
  };
}

const symbols = (items: { instrument: { symbol: string } }[]) =>
  items.map((item) => item.instrument.symbol);

describe('sectionOf', () => {
  it.each([
    ['SPY', 'etf', 'indices'],
    ['QQQ', 'etf', 'indices'],
    ['DIA', 'etf', 'indices'],
    ['IWM', 'etf', 'indices'],
    ['AAPL', 'stock', 'stocks'],
    ['VOO', 'etf', 'etfs'],
    ['XLK', 'etf', 'etfs'],
    ['CSPX.L', 'etf', 'irish-etfs'],
    ['VUAA.L', 'etf', 'irish-etfs'],
    ['EXUS.DE', 'etf', 'irish-etfs'],
    ['EUR/USD', 'forex', 'forex'],
    ['BTC/USD', 'crypto', 'crypto'],
  ] as const)('%s (%s) va en la sección %s', (symbol, type, expected) => {
    expect(sectionOf(row(symbol, { type }).instrument)).toBe(expected);
  });

  it.each(['index', 'commodity', 'bond'] as const)(
    'un instrumento de tipo %s no sale en ninguna sección',
    (type) => {
      expect(sectionOf(row('XYZ', { type }).instrument)).toBeNull();
    },
  );

  it('los ETF de índices tienen prioridad sobre el tipo, y los irlandeses sobre etf', () => {
    expect(sectionOf(row('SPY', { type: 'etf' }).instrument)).toBe('indices');
    expect(sectionOf(row('CSPX.L', { type: 'etf' }).instrument)).toBe('irish-etfs');
  });

  it('un símbolo parecido a una clave de los prototipos de objeto no cuenta como índice', () => {
    expect(sectionOf(row('CONSTRUCTOR', { type: 'stock' }).instrument)).toBe('stocks');
  });
});

describe('buildOverview: secciones', () => {
  const all = [
    row('BTC/USD', { type: 'crypto' }),
    row('EUR/USD', { type: 'forex' }),
    row('CSPX.L', { type: 'etf' }),
    row('XLK', { type: 'etf' }),
    row('MSFT'),
    row('AAPL'),
    row('SPY', { type: 'etf' }),
  ];

  it('van en el orden de OVERVIEW_SECTION_IDS con el título en español', () => {
    const overview = buildOverview(all, NOW);

    expect(overview.sections.map((section) => section.id)).toEqual([
      'indices',
      'stocks',
      'etfs',
      'irish-etfs',
      'forex',
      'crypto',
    ]);
    expect(overview.sections.map((section) => section.title)).toEqual([
      'Índices (vía ETF)',
      'Acciones',
      'ETF de EE.UU.',
      'ETF irlandeses (UCITS)',
      'Divisas',
      'Criptomonedas',
    ]);
    for (const section of overview.sections) {
      expect(section.title).toBe(OVERVIEW_SECTION_TITLES[section.id]);
    }
  });

  it('omite las secciones vacías', () => {
    const overview = buildOverview([row('AAPL'), row('BTC/USD', { type: 'crypto' })], NOW);

    expect(overview.sections.map((section) => section.id)).toEqual(['stocks', 'crypto']);
  });

  it('sin instrumentos no hay secciones ni movimientos', () => {
    expect(buildOverview([], NOW)).toEqual({
      sections: [],
      movers: { gainers: [], losers: [], mostActive: [] },
      generatedAt: '2026-12-01T15:00:00.000Z',
    });
  });

  it('los índices van en el orden de INDEX_PROXIES (SPY, QQQ, DIA, IWM) con el nombre del índice', () => {
    const overview = buildOverview(
      [
        row('IWM', { type: 'etf' }),
        row('DIA', { type: 'etf' }),
        row('SPY', { type: 'etf' }),
        row('QQQ', { type: 'etf' }),
      ],
      NOW,
    );

    const [indices] = overview.sections;
    expect(indices?.id).toBe('indices');
    expect(symbols(indices?.items ?? [])).toEqual(['SPY', 'QQQ', 'DIA', 'IWM']);
    expect(indices?.items.map((item) => item.label)).toEqual([
      'S&P 500',
      'Nasdaq 100',
      'Dow Jones',
      'Russell 2000',
    ]);
  });

  it('solo salen los índices que se siguen, sin huecos', () => {
    const overview = buildOverview([row('QQQ', { type: 'etf' }), row('SPY', { type: 'etf' })], NOW);

    expect(symbols(overview.sections[0]?.items ?? [])).toEqual(['SPY', 'QQQ']);
  });

  it('el resto de secciones va por símbolo y su label es el símbolo', () => {
    const overview = buildOverview(
      [row('TSLA'), row('AAPL'), row('MSFT'), row('NVDA'), row('AMZN')],
      NOW,
    );

    const [stocks] = overview.sections;
    expect(symbols(stocks?.items ?? [])).toEqual(['AAPL', 'AMZN', 'MSFT', 'NVDA', 'TSLA']);
    expect(stocks?.items.map((item) => item.label)).toEqual([
      'AAPL',
      'AMZN',
      'MSFT',
      'NVDA',
      'TSLA',
    ]);
  });

  it('SPY no aparece también en ETF de EE.UU., ni los irlandeses en ninguna otra sección', () => {
    const overview = buildOverview(all, NOW);

    const bySection = Object.fromEntries(
      overview.sections.map((section) => [section.id, symbols(section.items)]),
    );
    expect(bySection).toEqual({
      indices: ['SPY'],
      stocks: ['AAPL', 'MSFT'],
      etfs: ['XLK'],
      'irish-etfs': ['CSPX.L'],
      forex: ['EUR/USD'],
      crypto: ['BTC/USD'],
    });
  });

  it('los instrumentos de un tipo sin sección no salen', () => {
    const overview = buildOverview([row('XYZ', { type: 'commodity' }), row('AAPL')], NOW);

    expect(overview.sections.flatMap((section) => symbols(section.items))).toEqual(['AAPL']);
  });

  it('intraday es false solo para los ETF irlandeses', () => {
    const overview = buildOverview(all, NOW);

    const intraday = Object.fromEntries(
      overview.sections.flatMap((section) =>
        section.items.map((item) => [item.instrument.symbol, item.intraday]),
      ),
    );
    expect(intraday).toEqual({
      SPY: true,
      AAPL: true,
      MSFT: true,
      XLK: true,
      'CSPX.L': false,
      'EUR/USD': true,
      'BTC/USD': true,
    });
  });

  it('cada elemento lleva su cotización en el formato del contrato, su sparkline y su resumen', () => {
    const closes = [100, 101, 99.5];
    const overview = buildOverview(
      [row('AAPL', { changePercent: 1.5, volume: 7, closes }), row('MSFT', { noQuote: true })],
      NOW,
    );

    const [aapl, msft] = overview.sections[0]?.items ?? [];
    expect(aapl).toEqual({
      instrument: {
        symbol: 'AAPL',
        name: 'AAPL Inc.',
        exchange: 'NASDAQ',
        type: 'stock',
        currency: 'USD',
      },
      label: 'AAPL',
      quote: {
        symbol: 'AAPL',
        price: 100,
        change: 1.5,
        changePercent: 1.5,
        volume: 7,
        previousClose: 99,
        dayHigh: 101,
        dayLow: 98,
        updatedAt: '2026-12-01T14:59:00.000Z',
      },
      sparkline: closes,
      intraday: true,
    });
    expect(msft).toMatchObject({ quote: null, sparkline: [] });
  });

  it('generatedAt es la hora indicada en ISO 8601', () => {
    expect(buildOverview([], new Date('2026-12-01T15:00:00.123Z')).generatedAt).toBe(
      '2026-12-01T15:00:00.123Z',
    );
  });
});

describe('buildMovers', () => {
  const sections = (rows: OverviewRow[]) => buildOverview(rows, NOW).sections;

  it('gainers: solo variación positiva, de mayor a menor', () => {
    const movers = buildMovers(
      sections([
        row('AAA', { changePercent: 0.5 }),
        row('BBB', { changePercent: 3 }),
        row('CCC', { changePercent: -2 }),
        row('DDD', { changePercent: 0 }),
        row('EEE', { changePercent: 1.2 }),
      ]),
    );

    expect(symbols(movers.gainers)).toEqual(['BBB', 'EEE', 'AAA']);
  });

  it('losers: solo variación negativa, de la mayor caída a la menor', () => {
    const movers = buildMovers(
      sections([
        row('AAA', { changePercent: -0.5 }),
        row('BBB', { changePercent: -3 }),
        row('CCC', { changePercent: 2 }),
        row('DDD', { changePercent: 0 }),
        row('EEE', { changePercent: -1.2 }),
      ]),
    );

    expect(symbols(movers.losers)).toEqual(['BBB', 'EEE', 'AAA']);
  });

  it('mostActive: solo volumen mayor que 0, de mayor a menor', () => {
    const movers = buildMovers(
      sections([
        row('AAA', { volume: 100 }),
        row('BBB', { volume: 5000 }),
        row('CCC', { volume: 0 }),
        row('DDD', { volume: 2500 }),
      ]),
    );

    expect(symbols(movers.mostActive)).toEqual(['BBB', 'DDD', 'AAA']);
  });

  it('una variación exactamente 0 no sale ni en gainers ni en losers, pero sí en mostActive', () => {
    const movers = buildMovers(sections([row('FLAT', { changePercent: 0, volume: 10 })]));

    expect(movers.gainers).toEqual([]);
    expect(movers.losers).toEqual([]);
    expect(symbols(movers.mostActive)).toEqual(['FLAT']);
  });

  it(`cada lista tiene como mucho ${MOVERS_LIMIT} instrumentos`, () => {
    const rows = Array.from({ length: 12 }, (_unused, i) =>
      row(`S${String(i).padStart(2, '0')}`, { changePercent: i + 1, volume: (i + 1) * 100 }),
    );
    const losers = Array.from({ length: 12 }, (_unused, i) =>
      row(`L${String(i).padStart(2, '0')}`, { changePercent: -(i + 1) }),
    );

    const movers = buildMovers(sections([...rows, ...losers]));

    expect(movers.gainers).toHaveLength(MOVERS_LIMIT);
    expect(movers.losers).toHaveLength(MOVERS_LIMIT);
    expect(movers.mostActive).toHaveLength(MOVERS_LIMIT);
    expect(symbols(movers.gainers)).toEqual(['S11', 'S10', 'S09', 'S08', 'S07']);
    expect(symbols(movers.losers)).toEqual(['L11', 'L10', 'L09', 'L08', 'L07']);
  });

  it('los empates se desempatan por símbolo', () => {
    const movers = buildMovers(
      sections([
        row('CCC', { changePercent: 1, volume: 10 }),
        row('AAA', { changePercent: 1, volume: 10 }),
        row('BBB', { changePercent: 1, volume: 10 }),
      ]),
    );

    expect(symbols(movers.gainers)).toEqual(['AAA', 'BBB', 'CCC']);
    expect(symbols(movers.mostActive)).toEqual(['AAA', 'BBB', 'CCC']);
  });

  it('incluye índices (ETF), acciones y ETF de EE.UU., pero NO irlandeses, divisas ni cripto', () => {
    const movers = buildMovers(
      sections([
        row('SPY', { type: 'etf', changePercent: 0.8, volume: 100 }),
        row('AAPL', { changePercent: 0.7, volume: 90 }),
        row('XLK', { type: 'etf', changePercent: 0.6, volume: 80 }),
        row('CSPX.L', { type: 'etf', changePercent: 9, volume: 9999 }),
        row('EUR/USD', { type: 'forex', changePercent: 9, volume: 9999 }),
        row('BTC/USD', { type: 'crypto', changePercent: 9, volume: 9999 }),
      ]),
    );

    expect(symbols(movers.gainers)).toEqual(['SPY', 'AAPL', 'XLK']);
    expect(symbols(movers.mostActive)).toEqual(['SPY', 'AAPL', 'XLK']);
  });

  it('los instrumentos sin cotización no salen', () => {
    const movers = buildMovers(sections([row('AAPL', { noQuote: true }), row('MSFT')]));

    expect(symbols(movers.mostActive)).toEqual(['MSFT']);
  });

  it('cada elemento es el mismo OverviewItem de la sección, con su sparkline y su label', () => {
    const overview = buildOverview(
      [row('SPY', { type: 'etf', changePercent: 1, volume: 5, closes: [1, 2, 3] })],
      NOW,
    );

    const [spy] = overview.movers.gainers;
    expect(spy).toBe(overview.sections[0]?.items[0]);
    expect(spy).toMatchObject({ label: 'S&P 500', sparkline: [1, 2, 3] });
  });
});
