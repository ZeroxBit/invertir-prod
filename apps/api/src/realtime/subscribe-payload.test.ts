import { MAX_SYMBOLS_PER_REQUEST } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { parseSymbolsPayload } from './subscribe-payload';

describe('parseSymbolsPayload', () => {
  it('acepta una lista de símbolos válidos', () => {
    expect(parseSymbolsPayload({ symbols: ['AAPL', 'EUR/USD', 'BRK.B', 'CSPX.L'] })).toEqual({
      ok: true,
      symbols: ['AAPL', 'EUR/USD', 'BRK.B', 'CSPX.L'],
    });
  });

  it('normaliza los símbolos (mayúsculas y espacios)', () => {
    expect(parseSymbolsPayload({ symbols: [' aapl ', 'eur/usd'] })).toEqual({
      ok: true,
      symbols: ['AAPL', 'EUR/USD'],
    });
  });

  it('quita los repetidos, también tras normalizar, y conserva el orden', () => {
    expect(parseSymbolsPayload({ symbols: ['MSFT', 'aapl', 'AAPL', 'msft'] })).toEqual({
      ok: true,
      symbols: ['MSFT', 'AAPL'],
    });
  });

  it('acepta una lista vacía (no hace nada)', () => {
    expect(parseSymbolsPayload({ symbols: [] })).toEqual({ ok: true, symbols: [] });
  });

  it(`acepta exactamente ${MAX_SYMBOLS_PER_REQUEST} símbolos y rechaza uno más`, () => {
    const symbols = Array.from({ length: MAX_SYMBOLS_PER_REQUEST + 1 }, (_unused, i) => `S${i}`);

    expect(parseSymbolsPayload({ symbols: symbols.slice(0, MAX_SYMBOLS_PER_REQUEST) }).ok).toBe(
      true,
    );
    expect(parseSymbolsPayload({ symbols })).toEqual({
      ok: false,
      message: '"symbols" admite como máximo 50 símbolos por mensaje',
    });
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['un texto', 'AAPL'],
    ['un número', 5],
    ['una lista suelta', ['AAPL']],
  ])('rechaza un mensaje que es %s', (_name, payload) => {
    expect(parseSymbolsPayload(payload)).toEqual({
      ok: false,
      message: 'El mensaje debe ser un objeto con la forma { "symbols": ["AAPL", "EUR/USD"] }',
    });
  });

  it.each([
    ['falta symbols', {}],
    ['symbols es un texto', { symbols: 'AAPL' }],
    ['symbols es un objeto', { symbols: { 0: 'AAPL' } }],
    ['symbols es null', { symbols: null }],
  ])('rechaza el mensaje si %s', (_name, payload) => {
    expect(parseSymbolsPayload(payload)).toEqual({
      ok: false,
      message: '"symbols" debe ser una lista de símbolos, por ejemplo ["AAPL", "EUR/USD"]',
    });
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['caracteres no permitidos', 'AA$PL'],
    ['inyección', "'; DROP TABLE x; --"],
    ['ruta relativa', '../etc'],
    ['demasiado largo', 'A'.repeat(21)],
    ['un número', 5],
    ['null', null],
    ['un objeto', { symbol: 'AAPL' }],
  ])('rechaza un símbolo inválido (%s) indicando su posición', (_name, bad) => {
    const result = parseSymbolsPayload({ symbols: ['AAPL', bad] });

    expect(result).toEqual({
      ok: false,
      message: expect.stringMatching(/^El símbolo número 2 no es válido/),
    });
  });

  it('no repite en el mensaje de error el texto recibido', () => {
    const result = parseSymbolsPayload({ symbols: ['<script>alert(1)</script>'] });

    expect(JSON.stringify(result)).not.toContain('script');
  });
});
