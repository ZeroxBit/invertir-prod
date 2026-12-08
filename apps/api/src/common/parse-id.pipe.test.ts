import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { ParseIdPipe } from './parse-id.pipe';

describe('ParseIdPipe', () => {
  const pipe = new ParseIdPipe();

  it.each([
    ['1', 1],
    ['12', 12],
    ['2147483647', 2_147_483_647],
  ])('"%s" es el id %i', (value, expected) => {
    expect(pipe.transform(value)).toBe(expected);
  });

  it.each([
    '0',
    '-1',
    '01',
    '1.5',
    '1e1',
    '0x10',
    ' 1',
    '1 ',
    '',
    'abc',
    '+1',
    '2147483648',
    '99999999999',
    '12345678901',
  ])('rechaza "%s" con un 400', (value) => {
    expect(() => pipe.transform(value)).toThrow(BadRequestException);
  });
});
