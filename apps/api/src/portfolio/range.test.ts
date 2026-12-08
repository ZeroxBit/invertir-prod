import { PORTFOLIO_RANGES } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { addDays, addMonths, rangeStart } from './range';

describe('addDays', () => {
  it('suma y resta días cruzando meses, años y bisiestos', () => {
    expect(addDays('2026-03-02', 1)).toBe('2026-03-03');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-01-01', -10)).toBe('2025-12-22');
    expect(addDays('2026-04-01', 0)).toBe('2026-04-01');
  });
});

describe('addMonths', () => {
  it('resta meses', () => {
    expect(addMonths('2026-04-01', -1)).toBe('2026-03-01');
    expect(addMonths('2026-04-01', -3)).toBe('2026-01-01');
    expect(addMonths('2026-04-01', -12)).toBe('2025-04-01');
    expect(addMonths('2026-04-01', -60)).toBe('2021-04-01');
  });

  it('cruza el cambio de año', () => {
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
    expect(addMonths('2026-12-15', 2)).toBe('2027-02-15');
  });

  it('si el día no existe en el mes de destino, se queda en el último', () => {
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
    expect(addMonths('2024-03-31', -1)).toBe('2024-02-29');
    expect(addMonths('2026-05-31', -1)).toBe('2026-04-30');
    expect(addMonths('2024-02-29', -12)).toBe('2023-02-28');
  });
});

describe('rangeStart', () => {
  const today = '2026-04-01';

  it('cada rango empieza donde dice su nombre', () => {
    expect(rangeStart('1M', today)).toBe('2026-03-01');
    expect(rangeStart('3M', today)).toBe('2026-01-01');
    expect(rangeStart('6M', today)).toBe('2025-10-01');
    expect(rangeStart('1Y', today)).toBe('2025-04-01');
    expect(rangeStart('5Y', today)).toBe('2021-04-01');
    expect(rangeStart('YTD', today)).toBe('2026-01-01');
  });

  it('MAX no tiene inicio: es desde la primera operación', () => {
    expect(rangeStart('MAX', today)).toBeNull();
  });

  it('cubre todos los rangos del contrato', () => {
    for (const range of PORTFOLIO_RANGES) {
      const start = rangeStart(range, today);
      expect(start === null || start <= today).toBe(true);
    }
  });
});
