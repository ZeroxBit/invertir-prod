import { describe, expect, it } from 'vitest';

import { validateQuery } from './validate-query.test-utils';
import { SearchQueryDto } from './search-query.dto';

describe('SearchQueryDto', () => {
  it('acepta solo q y deja limit sin definir (el servicio aplica el valor por defecto)', async () => {
    const result = await validateQuery(SearchQueryDto, { q: 'apple' });

    expect(result).toMatchObject({ ok: true, value: { q: 'apple' } });
    expect(result.ok && result.value.limit).toBeUndefined();
  });

  it('recorta los espacios de q', async () => {
    const result = await validateQuery(SearchQueryDto, { q: '  apple  ' });

    expect(result.ok && result.value.q).toBe('apple');
  });

  it('convierte limit a número', async () => {
    const result = await validateQuery(SearchQueryDto, { q: 'a', limit: '25' });

    expect(result.ok && result.value.limit).toBe(25);
  });

  it('acepta los límites del rango de q (1 y 50 caracteres) y de limit (1 y 50)', async () => {
    expect((await validateQuery(SearchQueryDto, { q: 'a', limit: '1' })).ok).toBe(true);
    expect((await validateQuery(SearchQueryDto, { q: 'a'.repeat(50), limit: '50' })).ok).toBe(true);
  });

  it.each([
    ['falta q', {}],
    ['q vacío', { q: '' }],
    ['q solo con espacios', { q: '   ' }],
    ['q de 51 caracteres', { q: 'a'.repeat(51) }],
    ['q repetido', { q: ['a', 'b'] }],
  ])('rechaza la petición si %s', async (_name, query) => {
    const result = await validateQuery(SearchQueryDto, query);

    expect(result).toEqual({
      ok: false,
      messages: ['q es obligatorio y debe tener entre 1 y 50 caracteres'],
    });
  });

  it('no cuenta los espacios de los extremos para el máximo de 50 caracteres', async () => {
    const result = await validateQuery(SearchQueryDto, { q: ` ${'a'.repeat(50)} ` });

    expect(result.ok).toBe(true);
  });

  it.each(['0', '51', '-1', '1.5', 'abc', '', '1e1', '0x10', ' '])(
    'rechaza limit=%j con un solo mensaje en español',
    async (limit) => {
      const result = await validateQuery(SearchQueryDto, { q: 'a', limit });

      expect(result).toEqual({
        ok: false,
        messages: ['limit debe ser un número entero entre 1 y 50'],
      });
    },
  );

  it('rechaza los parámetros desconocidos, en español', async () => {
    const result = await validateQuery(SearchQueryDto, { q: 'a', foo: '1' });

    expect(result).toEqual({
      ok: false,
      messages: ['El parámetro "foo" no es válido para este endpoint'],
    });
  });
});
