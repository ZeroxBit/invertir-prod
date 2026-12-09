import { describe, expect, it } from 'vitest';

import { FAVORITES_CHANNEL } from './favorites';
import { FUNDAMENTALS_REQUEST_CHANNEL } from './fundamentals';
import { INSTRUMENT_TYPES, type Instrument } from './market';
import {
  NEWS_ARTICLE_CATEGORIES,
  NEWS_DEFAULT_LIMIT,
  NEWS_FEED_CATEGORIES,
  NEWS_FEED_INTERVAL_MINUTES,
  NEWS_MAX_LIMIT,
  NEWS_REQUEST_CHANNEL,
  NEWS_RETENTION_DAYS,
  NEWS_SIMILAR_ETFS,
  NEWS_STALE_MINUTES,
  NEWS_STATUSES,
  NEWS_SUMMARY_MAX_LENGTH,
  hasEuropeanExchangeSuffix,
  newsScopeFor,
  type InstrumentNewsResponse,
  type InstrumentNewsScope,
  type NewsItem,
  type NewsRequest,
  type NewsResponse,
} from './news';
import { NOTIFICATIONS_CHANNEL, QUOTES_CHANNEL, TRACKING_CHANNEL } from './realtime';
import { isValidSymbol } from './symbols';

type Reduced = Pick<Instrument, 'symbol' | 'type'>;

const IRISH_SYMBOLS = [
  'CSPX.L',
  'VUAA.L',
  'VUSA.L',
  'IWDA.L',
  'EQQQ.L',
  'CNDX.L',
  'VWRA.L',
  'EXUS.DE',
] as const;

describe('constantes de noticias', () => {
  it('las categorías generales son cuatro y las de una noticia añaden "company"', () => {
    expect(NEWS_FEED_CATEGORIES).toEqual(['general', 'crypto', 'forex', 'merger']);
    expect(NEWS_ARTICLE_CATEGORIES).toEqual(['general', 'crypto', 'forex', 'merger', 'company']);
    expect(NEWS_ARTICLE_CATEGORIES.slice(0, -1)).toEqual([...NEWS_FEED_CATEGORIES]);
    expect(NEWS_FEED_CATEGORIES).not.toContain('company');
  });

  it('define los estados de la descarga, en el orden del ciclo de vida', () => {
    expect(NEWS_STATUSES).toEqual(['pending', 'loading', 'ready', 'unavailable', 'error']);
  });

  it('los intervalos y límites son los del plan', () => {
    expect(NEWS_FEED_INTERVAL_MINUTES).toBe(10);
    expect(NEWS_STALE_MINUTES).toBe(15);
    expect(NEWS_RETENTION_DAYS).toBe(30);
    expect(NEWS_SUMMARY_MAX_LENGTH).toBe(280);
    expect(NEWS_DEFAULT_LIMIT).toBe(20);
    expect(NEWS_MAX_LIMIT).toBe(50);
  });

  it('las noticias de un valor se piden de nuevo más tarde que el ciclo de las generales', () => {
    expect(NEWS_STALE_MINUTES).toBeGreaterThan(NEWS_FEED_INTERVAL_MINUTES);
  });

  it('el límite por defecto cabe en el máximo y todo es positivo', () => {
    expect(NEWS_DEFAULT_LIMIT).toBeLessThanOrEqual(NEWS_MAX_LIMIT);
    for (const value of [
      NEWS_FEED_INTERVAL_MINUTES,
      NEWS_STALE_MINUTES,
      NEWS_RETENTION_DAYS,
      NEWS_SUMMARY_MAX_LENGTH,
      NEWS_DEFAULT_LIMIT,
      NEWS_MAX_LIMIT,
    ]) {
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }
  });

  it('el canal de peticiones es "news-request" y no choca con los demás canales', () => {
    expect(NEWS_REQUEST_CHANNEL).toBe('news-request');
    expect([
      QUOTES_CHANNEL,
      FAVORITES_CHANNEL,
      FUNDAMENTALS_REQUEST_CHANNEL,
      TRACKING_CHANNEL,
      NOTIFICATIONS_CHANNEL,
    ]).not.toContain(NEWS_REQUEST_CHANNEL);
  });
});

describe('NEWS_SIMILAR_ETFS', () => {
  it('tiene los ocho ETF irlandeses y su equivalente de EE.UU.', () => {
    expect(NEWS_SIMILAR_ETFS).toEqual({
      'CSPX.L': { symbol: 'SPY', sameIndex: true },
      'VUAA.L': { symbol: 'SPY', sameIndex: true },
      'VUSA.L': { symbol: 'SPY', sameIndex: true },
      'EQQQ.L': { symbol: 'QQQ', sameIndex: true },
      'CNDX.L': { symbol: 'QQQ', sameIndex: true },
      'IWDA.L': { symbol: 'URTH', sameIndex: true },
      'VWRA.L': { symbol: 'VT', sameIndex: false },
      'EXUS.DE': { symbol: 'EFA', sameIndex: false },
    });
    expect(Object.keys(NEWS_SIMILAR_ETFS).sort()).toEqual([...IRISH_SYMBOLS].sort());
  });

  it('solo VWRA.L y EXUS.DE siguen un índice distinto al de su equivalente (FTSE All-World frente a FTSE Global All Cap; MSCI World ex USA frente a MSCI EAFE)', () => {
    const different = Object.entries(NEWS_SIMILAR_ETFS)
      .filter(([, etf]) => !etf.sameIndex)
      .map(([symbol]) => symbol);
    expect(different).toEqual(['VWRA.L', 'EXUS.DE']);
  });

  it('los equivalentes son símbolos válidos de EE.UU., sin sufijo de bolsa europea', () => {
    for (const etf of Object.values(NEWS_SIMILAR_ETFS)) {
      expect(isValidSymbol(etf.symbol)).toBe(true);
      expect(hasEuropeanExchangeSuffix(etf.symbol)).toBe(false);
      expect(Object.keys(NEWS_SIMILAR_ETFS)).not.toContain(etf.symbol);
    }
  });

  it('los irlandeses de la tabla son todos europeos: sin tabla irían a "general"', () => {
    for (const symbol of Object.keys(NEWS_SIMILAR_ETFS)) {
      expect(hasEuropeanExchangeSuffix(symbol)).toBe(true);
    }
  });

  it('es de solo lectura', () => {
    expect(Object.isFrozen(NEWS_SIMILAR_ETFS)).toBe(true);
    for (const etf of Object.values(NEWS_SIMILAR_ETFS)) {
      expect(Object.isFrozen(etf)).toBe(true);
    }
  });
});

describe('hasEuropeanExchangeSuffix', () => {
  it.each([
    'CSPX.L',
    'SAP.DE',
    'ASML.AS',
    'MC.PA',
    'ENEL.MI',
    'NESN.SW',
    'SAN.MC',
    'cspx.l',
    ' vod.l ',
  ])('reconoce %j', (symbol) => {
    expect(hasEuropeanExchangeSuffix(symbol)).toBe(true);
  });

  it.each([
    'AAPL',
    'BRK.B',
    'BRK.A',
    'BF.B',
    'BF-B',
    'EUR/USD',
    'BTC/USD',
    'L',
    '.L',
    'LEN.B',
    '',
    // Acciones preferentes de EE.UU. (JPM serie PR): llevan ".PR" antes de la letra de serie, y
    // aquí la letra "L" no es la bolsa de Londres.
    'JPM.PR.L',
    'BAC.PR.L',
  ])('no reconoce %j', (symbol) => {
    expect(hasEuropeanExchangeSuffix(symbol)).toBe(false);
  });
});

describe('newsScopeFor', () => {
  it('las acciones y los ETF de EE.UU. ven las suyas', () => {
    expect(newsScopeFor({ symbol: 'AAPL', type: 'stock' })).toEqual({
      kind: 'company',
      symbol: 'AAPL',
    });
    expect(newsScopeFor({ symbol: 'SPY', type: 'etf' })).toEqual({
      kind: 'company',
      symbol: 'SPY',
    });
  });

  it.each([
    ['CSPX.L', 'SPY', true],
    ['VUAA.L', 'SPY', true],
    ['VUSA.L', 'SPY', true],
    ['EQQQ.L', 'QQQ', true],
    ['CNDX.L', 'QQQ', true],
    ['IWDA.L', 'URTH', true],
    ['VWRA.L', 'VT', false],
    ['EXUS.DE', 'EFA', false],
  ])('el ETF irlandés %s ve las de %s (mismo índice: %s)', (symbol, similar, sameIndex) => {
    expect(newsScopeFor({ symbol, type: 'etf' })).toEqual({
      kind: 'similar',
      symbol: similar,
      sameIndex,
    });
  });

  it('los ocho irlandeses de la tabla dan "similar" sea cual sea el tipo que traigan', () => {
    for (const symbol of IRISH_SYMBOLS) {
      for (const type of INSTRUMENT_TYPES) {
        expect(newsScopeFor({ symbol, type }).kind).toBe('similar');
      }
    }
  });

  it('BRK.B y BF.B no son europeos: ven sus propias noticias', () => {
    expect(newsScopeFor({ symbol: 'BRK.B', type: 'stock' })).toEqual({
      kind: 'company',
      symbol: 'BRK.B',
    });
    expect(newsScopeFor({ symbol: 'BF.B', type: 'stock' })).toEqual({
      kind: 'company',
      symbol: 'BF.B',
    });
  });

  it('las preferentes de EE.UU. (JPM.PR.L, BAC.PR.L) son "company": no son europeas', () => {
    for (const symbol of ['JPM.PR.L', 'BAC.PR.L']) {
      expect(newsScopeFor({ symbol, type: 'stock' })).toEqual({ kind: 'company', symbol });
    }
    expect(newsScopeFor({ symbol: ' jpm.pr.l ', type: 'stock' })).toEqual({
      kind: 'company',
      symbol: 'JPM.PR.L',
    });
  });

  it('normaliza mayúsculas y espacios', () => {
    expect(newsScopeFor({ symbol: ' cspx.l ', type: 'etf' })).toEqual({
      kind: 'similar',
      symbol: 'SPY',
      sameIndex: true,
    });
    expect(newsScopeFor({ symbol: ' aapl', type: 'stock' })).toEqual({
      kind: 'company',
      symbol: 'AAPL',
    });
    expect(newsScopeFor({ symbol: 'brk.b', type: 'stock' })).toEqual({
      kind: 'company',
      symbol: 'BRK.B',
    });
  });

  it('un valor europeo que no está en la tabla ve solo las generales (Finnhub da 403)', () => {
    expect(newsScopeFor({ symbol: 'VOD.L', type: 'stock' })).toEqual({
      kind: 'categories',
      categories: ['general'],
    });
    expect(newsScopeFor({ symbol: 'SAP.DE', type: 'stock' })).toEqual({
      kind: 'categories',
      categories: ['general'],
    });
    expect(newsScopeFor({ symbol: 'IUSA.L', type: 'etf' })).toEqual({
      kind: 'categories',
      categories: ['general'],
    });
    // La línea de Londres de EXUS.DE (el mismo fondo) ya no está en la tabla.
    expect(newsScopeFor({ symbol: 'EXUS.L', type: 'etf' })).toEqual({
      kind: 'categories',
      categories: ['general'],
    });
    expect(newsScopeFor({ symbol: 'asml.as', type: 'stock' })).toEqual({
      kind: 'categories',
      categories: ['general'],
    });
  });

  it('la cripto ve la categoría de cripto', () => {
    expect(newsScopeFor({ symbol: 'BTC/USD', type: 'crypto' })).toEqual({
      kind: 'categories',
      categories: ['crypto'],
    });
  });

  it('las divisas ven las de divisas y las generales', () => {
    expect(newsScopeFor({ symbol: 'EUR/USD', type: 'forex' })).toEqual({
      kind: 'categories',
      categories: ['forex', 'general'],
    });
  });

  it.each(['index', 'commodity', 'bond'] as const)('%s ve las generales', (type) => {
    expect(newsScopeFor({ symbol: 'XXX', type })).toEqual({
      kind: 'categories',
      categories: ['general'],
    });
  });

  it('cubre todos los tipos de instrumento', () => {
    for (const type of INSTRUMENT_TYPES) {
      const scope: InstrumentNewsScope = newsScopeFor({ symbol: 'ZZZ', type });
      expect(['company', 'categories']).toContain(scope.kind);
    }
  });

  it('las categorías del alcance son siempre generales (nunca "company")', () => {
    for (const type of INSTRUMENT_TYPES) {
      const scope = newsScopeFor({ symbol: 'ZZZ', type });
      if (scope.kind === 'categories') {
        for (const category of scope.categories) {
          expect(NEWS_FEED_CATEGORIES).toContain(category);
        }
      }
    }
  });

  it('devuelve un objeto nuevo en cada llamada: modificarlo no afecta a la siguiente', () => {
    const first = newsScopeFor({ symbol: 'EUR/USD', type: 'forex' });
    if (first.kind === 'categories') first.categories.push('merger');
    expect(newsScopeFor({ symbol: 'EUR/USD', type: 'forex' })).toEqual({
      kind: 'categories',
      categories: ['forex', 'general'],
    });
    const similar = newsScopeFor({ symbol: 'CSPX.L', type: 'etf' });
    if (similar.kind === 'similar') similar.symbol = 'XXX';
    expect(NEWS_SIMILAR_ETFS['CSPX.L']?.symbol).toBe('SPY');
  });

  it('los nombres de propiedades del prototipo no rompen la búsqueda en la tabla', () => {
    for (const symbol of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const input: Reduced = { symbol, type: 'stock' };
      expect(newsScopeFor(input).kind).toBe('company');
    }
  });
});

describe('contratos de noticias', () => {
  const item: NewsItem = {
    id: 1,
    headline: 'Apple sube tras sus resultados',
    summary: null,
    source: 'Reuters',
    url: 'https://finnhub.io/api/news?id=abc',
    publishedAt: '2026-12-08T15:00:00Z',
    category: 'company',
  };

  it('las respuestas viajan como JSON', () => {
    const response: NewsResponse = {
      items: [{ ...item, category: 'general' }],
      nextCursor: null,
      state: {
        status: 'ready',
        message: null,
        updatedAt: '2026-12-08T15:10:00Z',
        refreshing: false,
      },
    };
    const forInstrument: InstrumentNewsResponse = {
      symbol: 'CSPX.L',
      scope: { kind: 'similar', symbol: 'SPY', sameIndex: true },
      items: [item],
      nextCursor: 'abc',
      state: {
        status: 'unavailable',
        message: 'Falta la clave de Finnhub',
        updatedAt: null,
        refreshing: true,
      },
    };
    const request: NewsRequest = { symbol: 'SPY', at: '2026-12-08T15:00:00Z' };
    for (const value of [response, forInstrument, request]) {
      expect(JSON.parse(JSON.stringify(value))).toEqual(value);
    }
  });
});
