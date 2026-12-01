import { describe, expect, it } from 'vitest';

import { isOriginAllowed } from './realtime.adapter';

const ALLOWED = 'http://localhost:3200';

describe('isOriginAllowed', () => {
  it('admite el origen de la web', () => {
    expect(isOriginAllowed(ALLOWED, ALLOWED)).toBe(true);
  });

  it('admite a los clientes sin cabecera Origin (no son un navegador)', () => {
    expect(isOriginAllowed(undefined, ALLOWED)).toBe(true);
  });

  it.each([
    'http://evil.example.com',
    'http://localhost:3201',
    'https://localhost:3200',
    'http://localhost:3200.evil.example.com',
    'null',
    '',
  ])('rechaza el origen %j', (origin) => {
    expect(isOriginAllowed(origin, ALLOWED)).toBe(false);
  });
});
