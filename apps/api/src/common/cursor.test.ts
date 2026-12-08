import { describe, expect, it } from 'vitest';

import { MAX_CURSOR_LENGTH, decodeCursor, encodeCursor } from './cursor';

const isPair = (value: unknown): value is { d: string; i: number } =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { d?: unknown }).d === 'string' &&
  typeof (value as { i?: unknown }).i === 'number';

describe('cursores', () => {
  it('lo que se codifica se decodifica igual', () => {
    const cursor = encodeCursor({ d: '2026-03-02', i: 42 });
    expect(decodeCursor(cursor, isPair)).toEqual({ d: '2026-03-02', i: 42 });
  });

  it('es base64url: sin "+", "/" ni "="', () => {
    const cursor = encodeCursor({ d: '2026-03-02', i: 2_147_483_647, texto: '???>>>' });
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['vacío', ''],
    ['con caracteres que no son base64url', 'abc+/=='],
    ['con espacios', 'e30 '],
    ['base64url que no es JSON', Buffer.from('hola').toString('base64url')],
    ['JSON con otra forma', encodeCursor({ x: 1 })],
    ['JSON que no es un objeto', encodeCursor([1, 2])],
    ['demasiado largo', 'a'.repeat(MAX_CURSOR_LENGTH + 1)],
  ])('rechaza un cursor %s', (_name, cursor) => {
    expect(decodeCursor(cursor, isPair)).toBeNull();
  });

  it('el tamaño máximo es holgado para los cursores reales', () => {
    expect(encodeCursor({ d: '2026-03-02', i: 2_147_483_647 }).length).toBeLessThan(
      MAX_CURSOR_LENGTH / 2,
    );
  });
});
