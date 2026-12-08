import { describe, expect, it } from 'vitest';
import { STALE_AFTER_MINUTES, describeAge, minutesSince } from './age';

describe('describeAge', () => {
  it.each([
    [0, 'hace menos de 1 min'],
    [0.9, 'hace menos de 1 min'],
    [-5, 'hace menos de 1 min'],
    [1, 'hace 1 min'],
    [12.7, 'hace 12 min'],
    [59.9, 'hace 59 min'],
    [60, 'hace 1 h'],
    [185, 'hace 3 h'],
    [24 * 60, 'hace 1 día'],
    [3 * 24 * 60 + 5, 'hace 3 días'],
  ])('%s min es "%s"', (minutes, text) => {
    expect(describeAge(minutes)).toBe(text);
  });
});

describe('minutesSince', () => {
  it('da los minutos entre un instante ISO y ahora', () => {
    const now = Date.parse('2026-12-07T12:30:00.000Z');

    expect(minutesSince('2026-12-07T12:00:00.000Z', now)).toBe(30);
    expect(minutesSince('2026-12-07T12:29:30.000Z', now)).toBe(0.5);
  });

  it('con un instante inválido da null', () => {
    expect(minutesSince('ayer', Date.now())).toBeNull();
  });

  it('el aviso de descarga parada es a los 30 minutos', () => {
    expect(STALE_AFTER_MINUTES).toBe(30);
  });
});
