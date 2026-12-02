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

/**
 * Velas sintéticas y deterministas (un paseo aleatorio con un generador congruencial): `count`
 * velas cada `step` segundos desde `start`, con máximo, mínimo, cierre y volumen coherentes.
 */
export function syntheticCandles(count: number, start: number, step: number, seed = 7): Candle[] {
  let state = seed;
  const random = () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
    return state / 4_294_967_296;
  };
  const candles: Candle[] = [];
  let price = 100;
  for (let index = 0; index < count; index += 1) {
    const open = price;
    const close = Math.max(1, open + (random() - 0.5) * 4);
    const high = Math.max(open, close) + random() * 2;
    const low = Math.min(open, close) - random() * 2;
    candles.push({
      time: start + index * step,
      open,
      high,
      low: Math.max(0.5, low),
      close,
      volume: Math.round(1000 + random() * 9000),
    });
    price = close;
  }
  return candles;
}
