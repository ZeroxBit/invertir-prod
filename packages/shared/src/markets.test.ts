import { describe, expect, it } from 'vitest';

import {
  INDEX_PROXIES,
  MOVERS_LIMIT,
  OVERVIEW_SECTION_IDS,
  OVERVIEW_SECTION_TITLES,
  SPARKLINE_SESSIONS,
  type MarketOverview,
  type OverviewItem,
} from './markets';
import { isValidSymbol } from './symbols';

describe('secciones de la portada', () => {
  it('son seis, en este orden', () => {
    expect(OVERVIEW_SECTION_IDS).toEqual([
      'indices',
      'stocks',
      'etfs',
      'irish-etfs',
      'forex',
      'crypto',
    ]);
  });

  it('cada sección tiene un título en español, y solo ellas', () => {
    expect(Object.keys(OVERVIEW_SECTION_TITLES).sort()).toEqual([...OVERVIEW_SECTION_IDS].sort());
    expect(OVERVIEW_SECTION_TITLES).toEqual({
      indices: 'Índices (vía ETF)',
      stocks: 'Acciones',
      etfs: 'ETF de EE.UU.',
      'irish-etfs': 'ETF irlandeses (UCITS)',
      forex: 'Divisas',
      crypto: 'Criptomonedas',
    });
  });

  it('los títulos no se repiten', () => {
    const titles = Object.values(OVERVIEW_SECTION_TITLES);
    expect(new Set(titles).size).toBe(titles.length);
  });
});

describe('INDEX_PROXIES', () => {
  it('representa los cuatro índices con su ETF', () => {
    expect(INDEX_PROXIES).toEqual({
      SPY: 'S&P 500',
      QQQ: 'Nasdaq 100',
      DIA: 'Dow Jones',
      IWM: 'Russell 2000',
    });
  });

  it('las claves son símbolos válidos', () => {
    for (const symbol of Object.keys(INDEX_PROXIES)) {
      expect(isValidSymbol(symbol)).toBe(true);
    }
  });
});

describe('límites de la portada', () => {
  it('la minigráfica abarca 30 sesiones y cada lista de movimientos, 5 instrumentos', () => {
    expect(SPARKLINE_SESSIONS).toBe(30);
    expect(MOVERS_LIMIT).toBe(5);
  });
});

describe('contratos de la portada', () => {
  it('permiten construir una respuesta con la forma esperada', () => {
    const item: OverviewItem = {
      instrument: {
        symbol: 'SPY',
        name: 'SPDR S&P 500 ETF Trust',
        exchange: 'NYSE',
        type: 'etf',
        currency: 'USD',
      },
      label: INDEX_PROXIES.SPY as string,
      quote: null,
      sparkline: [],
      intraday: true,
    };
    const overview: MarketOverview = {
      sections: [{ id: 'indices', title: OVERVIEW_SECTION_TITLES.indices, items: [item] }],
      movers: { gainers: [item], losers: [], mostActive: [] },
      generatedAt: '2026-12-01T15:00:00.000Z',
    };

    expect(overview.sections[0]?.items[0]?.label).toBe('S&P 500');
    expect(overview.movers.gainers).toHaveLength(1);
  });
});
