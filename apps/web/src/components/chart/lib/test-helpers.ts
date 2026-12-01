import type { Candle } from '@invertir/shared';

/** Vela de prueba con apertura/cierre/máximo/mínimo coherentes; `overrides` pisa cualquier campo. */
export function makeCandle(time: number, overrides: Partial<Candle> = {}): Candle {
  return {
    time,
    open: 100,
    high: 102,
    low: 99,
    close: 101,
    volume: 1000,
    ...overrides,
  };
}

/** Segundos Unix de una fecha UTC (`utc(2026, 12, 1, 14, 30)`; el mes empieza en 1). */
export function utc(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute) / 1000;
}
