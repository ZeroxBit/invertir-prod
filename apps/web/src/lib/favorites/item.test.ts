import { describe, expect, it } from 'vitest';
import { makeInstrument } from '@/components/instrument/test-fixtures';
import { makeItem } from '@/components/markets/fixtures';
import {
  favoriteSectionId,
  isFavoritesResponse,
  itemFromInstrument,
  quoteIntervalText,
} from './item';

describe('itemFromInstrument', () => {
  it('convierte la ficha en un elemento de la portada con su cotización', () => {
    const detail = makeInstrument();

    const item = itemFromInstrument(detail);

    expect(item).toMatchObject({
      instrument: {
        symbol: 'AAPL',
        name: 'Apple Inc.',
        exchange: 'NASDAQ',
        type: 'stock',
        currency: 'USD',
        micCode: 'XNGS',
      },
      label: 'AAPL',
      sparkline: [],
      intraday: true,
    });
    expect(item.quote).toBe(detail.quote);
  });

  it('sin MIC no lo inventa y conserva que no tiene datos intradía', () => {
    const item = itemFromInstrument(
      makeInstrument({ symbol: 'CSPX.L', micCode: undefined, intraday: false, quote: null }),
    );

    expect('micCode' in item.instrument).toBe(false);
    expect(item.intraday).toBe(false);
    expect(item.quote).toBeNull();
  });
});

describe('favoriteSectionId', () => {
  it('distingue acciones, ETF de EE.UU. e irlandeses (sin datos intradía)', () => {
    expect(favoriteSectionId(makeItem('AAPL', 'stock'))).toBe('stocks');
    expect(favoriteSectionId(makeItem('SPY', 'etf'))).toBe('etfs');
    expect(favoriteSectionId(makeItem('CSPX.L', 'etf', { intraday: false }))).toBe('irish-etfs');
  });
});

describe('quoteIntervalText', () => {
  it('con 60 s o más dice "Precios cada N min"', () => {
    expect(quoteIntervalText(60)).toBe('Precios cada 1 min');
    expect(quoteIntervalText(120)).toBe('Precios cada 2 min');
    expect(quoteIntervalText(600)).toBe('Precios cada 10 min');
  });

  it('redondea los minutos', () => {
    expect(quoteIntervalText(89)).toBe('Precios cada 1 min');
    expect(quoteIntervalText(150)).toBe('Precios cada 3 min');
  });

  it('con menos de 60 s dice "Precios en vivo"', () => {
    expect(quoteIntervalText(59)).toBe('Precios en vivo');
    expect(quoteIntervalText(15)).toBe('Precios en vivo');
  });

  it('sin intervalo conocido no dice nada', () => {
    expect(quoteIntervalText(null)).toBeNull();
    expect(quoteIntervalText(undefined)).toBeNull();
    expect(quoteIntervalText(0)).toBeNull();
    expect(quoteIntervalText(Number.NaN)).toBeNull();
  });
});

describe('isFavoritesResponse', () => {
  it('acepta una respuesta con items y max', () => {
    expect(isFavoritesResponse({ items: [], max: 30, quoteIntervalSeconds: null })).toBe(true);
  });

  it('rechaza lo que no tiene esa forma (por ejemplo, otra respuesta de la API)', () => {
    expect(isFavoritesResponse({ sections: [], generatedAt: 'x' })).toBe(false);
    expect(isFavoritesResponse(null)).toBe(false);
    expect(isFavoritesResponse('x')).toBe(false);
    expect(isFavoritesResponse({ items: 'no', max: 30 })).toBe(false);
  });
});
