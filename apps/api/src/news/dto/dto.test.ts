import { NEWS_FEED_CATEGORIES, NEWS_MAX_LIMIT } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { validateQuery } from '../../instruments/dto/validate-query.test-utils';
import { CATEGORY_ERROR, InstrumentNewsQueryDto, NewsQueryDto } from './news-query.dto';

const LIMIT_MESSAGE = `limit debe ser un número entero entre 1 y ${NEWS_MAX_LIMIT}`;

describe('NewsQueryDto (GET /news)', () => {
  it('sin parámetros es válido', async () => {
    expect(await validateQuery(NewsQueryDto, {})).toMatchObject({ ok: true });
  });

  it.each(NEWS_FEED_CATEGORIES)('acepta la categoría %s', async (category) => {
    expect(await validateQuery(NewsQueryDto, { category })).toEqual({
      ok: true,
      value: expect.objectContaining({ category }),
    });
  });

  it.each(['company', 'GENERAL', 'General', ' general', 'todas', '', 'general,crypto'])(
    'rechaza category=%j (company tampoco: GET /news nunca la muestra)',
    async (category) => {
      expect(await validateQuery(NewsQueryDto, { category })).toEqual({
        ok: false,
        messages: [CATEGORY_ERROR],
      });
    },
  );

  it('rechaza una category repetida', async () => {
    expect(await validateQuery(NewsQueryDto, { category: ['general', 'crypto'] })).toEqual({
      ok: false,
      messages: [CATEGORY_ERROR],
    });
  });

  it('el mensaje de category está en español y lista las cuatro', () => {
    expect(CATEGORY_ERROR).toBe('category debe ser una de: general, crypto, forex, merger');
  });

  it('convierte limit a número', async () => {
    expect(await validateQuery(NewsQueryDto, { limit: '10', category: 'crypto' })).toEqual({
      ok: true,
      value: expect.objectContaining({ limit: 10, category: 'crypto' }),
    });
    expect(await validateQuery(NewsQueryDto, { limit: String(NEWS_MAX_LIMIT) })).toMatchObject({
      ok: true,
    });
    expect(await validateQuery(NewsQueryDto, { limit: '1' })).toMatchObject({ ok: true });
  });

  it.each(['0', '-1', '1.5', 'abc', '1e1', '', `${NEWS_MAX_LIMIT + 1}`, '9999999999999999999'])(
    'rechaza limit=%j',
    async (limit) => {
      expect(await validateQuery(NewsQueryDto, { limit })).toEqual({
        ok: false,
        messages: [LIMIT_MESSAGE],
      });
    },
  );

  it('acota la longitud del cursor y no admite uno que no sea texto', async () => {
    expect(await validateQuery(NewsQueryDto, { cursor: 'x'.repeat(201) })).toEqual({
      ok: false,
      messages: ['cursor no es válido'],
    });
    const repeated = await validateQuery(NewsQueryDto, { cursor: ['a', 'b'] });
    expect(repeated.ok).toBe(false);
    if (!repeated.ok) expect(new Set(repeated.messages)).toEqual(new Set(['cursor no es válido']));
    expect(await validateQuery(NewsQueryDto, { cursor: 'abc_-' })).toMatchObject({ ok: true });
  });

  it('rechaza los parámetros desconocidos, en español', async () => {
    expect(await validateQuery(NewsQueryDto, { symbol: 'AAPL' })).toEqual({
      ok: false,
      messages: ['El parámetro "symbol" no es válido para este endpoint'],
    });
  });
});

describe('InstrumentNewsQueryDto (GET /instruments/:symbol/news)', () => {
  it('acepta limit y cursor', async () => {
    expect(await validateQuery(InstrumentNewsQueryDto, { limit: '5', cursor: 'abc' })).toEqual({
      ok: true,
      value: expect.objectContaining({ limit: 5, cursor: 'abc' }),
    });
  });

  it('no admite category: la elige el tipo de instrumento', async () => {
    expect(await validateQuery(InstrumentNewsQueryDto, { category: 'general' })).toEqual({
      ok: false,
      messages: ['El parámetro "category" no es válido para este endpoint'],
    });
  });

  it.each(['0', `${NEWS_MAX_LIMIT + 1}`, 'x'])('rechaza limit=%j', async (limit) => {
    expect(await validateQuery(InstrumentNewsQueryDto, { limit })).toEqual({
      ok: false,
      messages: [LIMIT_MESSAGE],
    });
  });
});
