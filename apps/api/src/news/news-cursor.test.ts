import { describe, expect, it } from 'vitest';

import { decodeNewsCursor, encodeNewsCursor, isNewsPosition } from './news-cursor';

/** Un cursor con cualquier JSON dentro, también lo que `encodeCursor` no admitiría. */
const encodeCursor = (value: unknown): string =>
  Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

const decodeRaw = (cursor: string): unknown =>
  JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));

describe('encodeNewsCursor y decodeNewsCursor', () => {
  it('guardan la fecha en milisegundos y el id, y los devuelven tal cual', () => {
    const publishedAt = new Date('2026-12-08T15:30:45.123Z');
    const cursor = encodeNewsCursor({ publishedAt, id: 4321 });

    expect(decodeRaw(cursor)).toEqual({ t: publishedAt.getTime(), i: 4321 });
    expect(decodeNewsCursor(cursor)).toEqual({ t: publishedAt.getTime(), i: 4321 });
  });

  it('es opaco y apto para una URL (base64url)', () => {
    const cursor = encodeNewsCursor({ publishedAt: new Date(0), id: 1 });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('admite los extremos válidos: 1970, el fin del año 9999 y el mayor id de 32 bits', () => {
    expect(decodeNewsCursor(encodeCursor({ t: 0, i: 1 }))).toEqual({ t: 0, i: 1 });
    const t = Date.UTC(9999, 11, 31, 23, 59, 59, 999);
    expect(decodeNewsCursor(encodeCursor({ t, i: 2_147_483_647 }))).toEqual({
      t,
      i: 2_147_483_647,
    });
  });
});

describe('decodeNewsCursor: cursores hostiles', () => {
  const valid = { t: 1_780_000_000_000, i: 7 };

  it.each([
    ['sin t', { i: 7 }],
    ['sin i', { t: 1_780_000_000_000 }],
    ['con un campo de más', { ...valid, extra: 1 }],
    ['con el formato de los avisos ({ i })', { i: 7 }],
    ['con t como texto', { t: '1780000000000', i: 7 }],
    ['con i como texto', { t: 1_780_000_000_000, i: '7' }],
    ['con t decimal', { t: 1.5, i: 7 }],
    ['con i decimal', { t: 1_780_000_000_000, i: 7.5 }],
    ['con t negativo', { t: -1, i: 7 }],
    ['con i cero', { t: 1_780_000_000_000, i: 0 }],
    ['con i negativo', { t: 1_780_000_000_000, i: -3 }],
    ['con i mayor que un entero de 32 bits', { t: 1_780_000_000_000, i: 2_147_483_648 }],
    ['con t después del año 9999', { t: Date.UTC(9999, 11, 31, 23, 59, 59, 999) + 1, i: 7 }],
    ['con t que no es seguro como entero', { t: 2 ** 53, i: 7 }],
    ['con t nulo', { t: null, i: 7 }],
    ['con i nulo', { t: 1_780_000_000_000, i: null }],
    ['con t como objeto', { t: {}, i: 7 }],
    ['con i como lista', { t: 1_780_000_000_000, i: [7] }],
    ['con t booleano', { t: true, i: 7 }],
  ])('rechaza un cursor %s', (_name, payload) => {
    expect(decodeNewsCursor(encodeCursor(payload))).toBeNull();
  });

  it.each([
    ['una lista', [1_780_000_000_000, 7]],
    ['un número', 7],
    ['un texto', 'hola'],
    ['null', null],
    ['un booleano', true],
  ])('rechaza un cursor que es %s', (_name, payload) => {
    expect(decodeNewsCursor(encodeCursor(payload))).toBeNull();
  });

  it('rechaza el texto que no es base64url, no es JSON o es demasiado largo', () => {
    expect(decodeNewsCursor('')).toBeNull();
    expect(decodeNewsCursor('no es un cursor')).toBeNull();
    expect(decodeNewsCursor('abc+/=')).toBeNull();
    expect(decodeNewsCursor('%7B%22t%22%3A1%7D')).toBeNull();
    expect(decodeNewsCursor(Buffer.from('{no es json', 'utf8').toString('base64url'))).toBeNull();
    expect(decodeNewsCursor('a'.repeat(201))).toBeNull();
  });

  it('un JSON con __proto__ no contamina nada ni pasa la comprobación', () => {
    const raw = Buffer.from('{"__proto__":{"t":1,"i":1},"t":1,"i":1}', 'utf8').toString(
      'base64url',
    );
    expect(decodeNewsCursor(raw)).toBeNull();
    expect(({} as { t?: unknown }).t).toBeUndefined();
  });

  it('isNewsPosition acepta solo la forma exacta', () => {
    expect(isNewsPosition(valid)).toBe(true);
    expect(isNewsPosition({ ...valid, extra: undefined })).toBe(false);
    expect(isNewsPosition(undefined)).toBe(false);
    expect(isNewsPosition(Object.create({ t: 1, i: 1 }))).toBe(false);
  });
});
