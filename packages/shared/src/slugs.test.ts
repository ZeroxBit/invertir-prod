import { describe, expect, it } from 'vitest';

import { isValidSymbol } from './symbols';
import { slugToSymbol, symbolToSlug } from './slugs';

describe('symbolToSlug', () => {
  it.each([
    ['EUR/USD', 'EUR_USD'],
    ['BTC/USD', 'BTC_USD'],
    ['BRK.B', 'BRK.B'],
    ['CSPX.L', 'CSPX.L'],
    ['SXR8.DE', 'SXR8.DE'],
    ['BF-B', 'BF-B'],
    ['AAPL', 'AAPL'],
  ])('el slug de %j es %j', (symbol, slug) => {
    expect(symbolToSlug(symbol)).toBe(slug);
  });

  it('el slug no contiene ninguna barra, así que cabe en un segmento de ruta', () => {
    expect(symbolToSlug('EUR/USD')).not.toContain('/');
  });
});

describe('slugToSymbol', () => {
  it.each([
    ['EUR_USD', 'EUR/USD'],
    ['BRK.B', 'BRK.B'],
    ['CSPX.L', 'CSPX.L'],
  ])('convierte %j en %j', (slug, symbol) => {
    expect(slugToSymbol(slug)).toBe(symbol);
  });

  it.each(['EUR/USD', 'BTC/USD', 'BRK.B', 'CSPX.L', 'BF-B', 'SXR8.DE', 'AAPL', '3M'])(
    'ida y vuelta: %j se recupera tal cual',
    (symbol) => {
      expect(slugToSymbol(symbolToSlug(symbol))).toBe(symbol);
    },
  );

  it('normaliza las minúsculas', () => {
    expect(slugToSymbol('eur_usd')).toBe('EUR/USD');
    expect(slugToSymbol('brk.b')).toBe('BRK.B');
    expect(slugToSymbol('cspx.l')).toBe('CSPX.L');
  });

  it('decodifica un segmento codificado (%2F y %5F, en mayúsculas o minúsculas)', () => {
    expect(slugToSymbol('EUR%2FUSD')).toBe('EUR/USD');
    expect(slugToSymbol('eur%2fusd')).toBe('EUR/USD');
    expect(slugToSymbol('EUR%5FUSD')).toBe('EUR/USD');
    expect(slugToSymbol('BRK%2EB')).toBe('BRK.B');
  });

  it.each([
    ['vacío', ''],
    ['ruta relativa', '../x'],
    ['con espacio', 'a b'],
    ['con espacios codificados', 'EUR%20USD'],
    ['espacios en los extremos', ' AAPL '],
    ['codificación rota', '%E0%A4%A'],
    ['porcentaje suelto', '%'],
    ['demasiado largo', 'A'.repeat(21)],
    ['caracteres no permitidos', 'AA$PL'],
    ['barra al principio', '_USD'],
    ['solo un guion bajo', '_'],
    ['secuencia ..', 'A..B'],
    ['empieza por punto', '.AAPL'],
    ['nombre de ruta con barra codificada y subida', '..%2Fetc'],
  ])('devuelve null con un slug inválido (%s)', (_name, slug) => {
    expect(slugToSymbol(slug)).toBeNull();
  });

  it('todo lo que devuelve es un símbolo válido', () => {
    for (const slug of ['eur_usd', 'EUR%2FUSD', 'brk.b', 'SXR8.DE']) {
      expect(isValidSymbol(slugToSymbol(slug))).toBe(true);
    }
  });

  it('el guion bajo es la única forma de escribir la barra: el slug nunca coincide con otro símbolo', () => {
    // `_` no es válido en un símbolo, así que no hay símbolos que colisionen con un slug.
    expect(isValidSymbol('EUR_USD')).toBe(false);
  });
});
