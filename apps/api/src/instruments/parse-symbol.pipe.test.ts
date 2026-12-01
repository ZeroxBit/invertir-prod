import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { ParseSymbolPipe } from './parse-symbol.pipe';

describe('ParseSymbolPipe', () => {
  const pipe = new ParseSymbolPipe();

  it.each([
    ['AAPL', 'AAPL'],
    ['aapl', 'AAPL'],
    [' brk.b ', 'BRK.B'],
    ['eur/usd', 'EUR/USD'],
    ['BTC/USD', 'BTC/USD'],
    ['cspx.l', 'CSPX.L'],
    ['SXR8.DE', 'SXR8.DE'],
    ['bf-b', 'BF-B'],
  ])('normaliza %s como %s', (input, expected) => {
    expect(pipe.transform(input)).toBe(expected);
  });

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['empieza por un punto', '.AAPL'],
    ['secuencia ..', 'AA..PL'],
    ['ruta relativa', '../etc'],
    ['demasiado largo', 'A'.repeat(21)],
    ['carácter no permitido', 'AAPL;DROP'],
    ['comilla', "AAPL'"],
    ['porcentaje', 'AA%PL'],
  ])('responde 400 si el símbolo no es válido (%s)', (_name, input) => {
    expect(() => pipe.transform(input)).toThrow(BadRequestException);
  });

  it('el mensaje de error está en español y no repite el texto recibido', () => {
    try {
      pipe.transform('<script>');
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      const message = (error as BadRequestException).message;
      expect(message).toMatch(/^El símbolo no es válido/);
      expect(message).not.toContain('<script>');
    }
  });
});
