import { describe, expect, it } from 'vitest';
import { getTrend } from './trend';

describe('getTrend', () => {
  it('distingue sube, baja y sin cambios', () => {
    expect(getTrend(0.01)).toBe('up');
    expect(getTrend(-3)).toBe('down');
    expect(getTrend(0)).toBe('flat');
  });

  it('trata los valores ausentes o inválidos como sin cambios', () => {
    expect(getTrend(null)).toBe('flat');
    expect(getTrend(undefined)).toBe('flat');
    expect(getTrend(Number.NaN)).toBe('flat');
  });
});
