import { MAX_FAVORITES } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { createValidationPipe } from '../../app.setup';
import { ReorderFavoritesDto } from './reorder-favorites.dto';

/** Pasa el cuerpo por el MISMO ValidationPipe que usa la API. */
async function validateBody(body: unknown) {
  try {
    const value = (await createValidationPipe().transform(body, {
      type: 'body',
      metatype: ReorderFavoritesDto,
    })) as ReorderFavoritesDto;
    return { ok: true as const, value };
  } catch (error) {
    const response = (error as { getResponse?: () => { message: string[] } }).getResponse?.();
    return { ok: false as const, messages: response?.message ?? [String(error)] };
  }
}

describe('ReorderFavoritesDto', () => {
  it('acepta una lista de símbolos', async () => {
    const result = await validateBody({ symbols: ['AAPL', 'MSFT', 'CSPX.L', 'BRK.B'] });

    expect(result).toMatchObject({
      ok: true,
      value: { symbols: ['AAPL', 'MSFT', 'CSPX.L', 'BRK.B'] },
    });
  });

  it('acepta una lista vacía', async () => {
    expect(await validateBody({ symbols: [] })).toMatchObject({ ok: true });
  });

  it('normaliza los símbolos: mayúsculas y sin espacios', async () => {
    const result = await validateBody({ symbols: [' aapl ', 'cspx.l'] });

    expect(result.ok && result.value.symbols).toEqual(['AAPL', 'CSPX.L']);
  });

  it(`acepta exactamente ${MAX_FAVORITES} símbolos y rechaza uno más`, async () => {
    const symbols = Array.from({ length: MAX_FAVORITES + 1 }, (_unused, i) => `S${i}`);

    expect((await validateBody({ symbols: symbols.slice(0, MAX_FAVORITES) })).ok).toBe(true);
    expect(await validateBody({ symbols })).toEqual({
      ok: false,
      messages: ['symbols admite como máximo 30 símbolos'],
    });
  });

  it.each([
    ['falta symbols', {}],
    ['symbols es un texto', { symbols: 'AAPL' }],
    ['symbols es un objeto', { symbols: { 0: 'AAPL' } }],
    ['symbols es null', { symbols: null }],
  ])('rechaza con UN solo mensaje en español si %s', async (_name, body) => {
    expect(await validateBody(body)).toEqual({
      ok: false,
      messages: ['symbols debe ser una lista de símbolos, por ejemplo ["AAPL", "MSFT"]'],
    });
  });

  it.each([
    ['vacío', ['AAPL', '']],
    ['con caracteres raros', ['AAPL', 'AA$PL']],
    ['demasiado largo', ['AAPL', 'A'.repeat(21)]],
    ['que no es un texto', ['AAPL', 5]],
    ['con ..', ['AAPL', 'A..B']],
  ])('rechaza un símbolo %s indicando su posición', async (_name, symbols) => {
    expect(await validateBody({ symbols })).toEqual({
      ok: false,
      messages: [expect.stringMatching(/^El símbolo número 2 de symbols no es válido/)],
    });
  });

  it('rechaza las propiedades desconocidas', async () => {
    expect(await validateBody({ symbols: ['AAPL'], extra: 1 })).toEqual({
      ok: false,
      messages: ['El parámetro "extra" no es válido para este endpoint'],
    });
  });
});
