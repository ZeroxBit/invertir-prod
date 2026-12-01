import { OVERVIEW_SECTION_IDS } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import { SECTION_DESCRIPTIONS, priceCurrency, priceOptions, showsVolume } from './sections';

describe('showsVolume', () => {
  it('oculta el volumen en divisas y cripto y lo muestra en el resto', () => {
    expect(showsVolume('forex')).toBe(false);
    expect(showsVolume('crypto')).toBe(false);
    expect(showsVolume('stocks')).toBe(true);
    expect(showsVolume('etfs')).toBe(true);
    expect(showsVolume('irish-etfs')).toBe(true);
    expect(showsVolume('indices')).toBe(true);
  });
});

describe('priceCurrency', () => {
  it('omite el dólar, que se explica en la descripción de la sección', () => {
    expect(priceCurrency('stocks', 'USD')).toBeUndefined();
    expect(priceCurrency('crypto', 'usd')).toBeUndefined();
  });

  it('conserva otras divisas', () => {
    expect(priceCurrency('stocks', 'EUR')).toBe('EUR');
  });

  it('los ETF irlandeses llevan siempre su divisa, también el dólar', () => {
    expect(priceCurrency('irish-etfs', 'USD')).toBe('USD');
    expect(priceCurrency('irish-etfs', 'GBX')).toBe('GBX');
  });
});

describe('priceOptions', () => {
  it('toma el símbolo y el tipo del instrumento', () => {
    expect(priceOptions({ symbol: 'EUR/USD', type: 'forex' })).toEqual({
      symbol: 'EUR/USD',
      type: 'forex',
    });
  });
});

describe('SECTION_DESCRIPTIONS', () => {
  it('describe todas las secciones de la portada', () => {
    for (const id of OVERVIEW_SECTION_IDS) {
      expect(SECTION_DESCRIPTIONS[id]).toMatch(/\S/);
    }
  });
});
