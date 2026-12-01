import { describe, expect, it } from 'vitest';
import { makeCandle, utc } from './test-helpers';
import { chartTime, placeCandles, shiftToZone, zoneOffsetSeconds } from './time-zone';

const HOUR = 3600;

describe('zoneOffsetSeconds', () => {
  it('da el desfase de cada zona, positivo al este y negativo al oeste', () => {
    const winter = utc(2026, 12, 1, 15);
    expect(zoneOffsetSeconds(winter, 'UTC')).toBe(0);
    expect(zoneOffsetSeconds(winter, 'America/Mexico_City')).toBe(-6 * HOUR);
    expect(zoneOffsetSeconds(winter, 'America/New_York')).toBe(-5 * HOUR);
    expect(zoneOffsetSeconds(winter, 'Europe/Madrid')).toBe(1 * HOUR);
    expect(zoneOffsetSeconds(winter, 'Asia/Kolkata')).toBe(5.5 * HOUR);
  });

  it('respeta el horario de verano de cada fecha', () => {
    expect(zoneOffsetSeconds(utc(2026, 7, 1, 14), 'America/New_York')).toBe(-4 * HOUR);
    expect(zoneOffsetSeconds(utc(2026, 7, 1, 14), 'Europe/Madrid')).toBe(2 * HOUR);
    // México no tiene horario de verano desde 2022.
    expect(zoneOffsetSeconds(utc(2026, 7, 1, 14), 'America/Mexico_City')).toBe(-6 * HOUR);
  });

  it('cambia justo en el instante del cambio de hora', () => {
    // Nueva York adelanta el reloj el 8 de marzo de 2026 a las 07:00 UTC.
    const change = utc(2026, 3, 8, 7);
    expect(zoneOffsetSeconds(change - 1, 'America/New_York')).toBe(-5 * HOUR);
    expect(zoneOffsetSeconds(change, 'America/New_York')).toBe(-4 * HOUR);
    // ...y lo retrasa el 1 de noviembre de 2026 a las 06:00 UTC.
    const back = utc(2026, 11, 1, 6);
    expect(zoneOffsetSeconds(back - 1, 'America/New_York')).toBe(-4 * HOUR);
    expect(zoneOffsetSeconds(back, 'America/New_York')).toBe(-5 * HOUR);
  });

  it('con una zona inexistente lanza un error en vez de devolver un valor engañoso', () => {
    expect(() => zoneOffsetSeconds(utc(2026, 1, 1), 'No/Existe')).toThrow();
  });
});

describe('shiftToZone y chartTime', () => {
  it('9:30 ET se pinta como las 8:30 de Ciudad de México', () => {
    const open = utc(2026, 12, 1, 14, 30); // 9:30 en Nueva York (invierno)
    expect(shiftToZone(open, 'America/Mexico_City')).toBe(utc(2026, 12, 1, 8, 30));
    expect(shiftToZone(open, 'America/New_York')).toBe(utc(2026, 12, 1, 9, 30));
    expect(shiftToZone(open, 'Europe/Madrid')).toBe(utc(2026, 12, 1, 15, 30));
  });

  it('desplaza con el desfase de cada vela, no con el de hoy', () => {
    const summer = utc(2026, 7, 1, 13, 30); // 9:30 EDT
    expect(shiftToZone(summer, 'America/New_York')).toBe(utc(2026, 7, 1, 9, 30));
  });

  it('desplaza las velas intradía y no toca 1D, 1S ni 1M', () => {
    const time = utc(2026, 12, 1, 14, 30);
    for (const interval of ['1m', '5m', '15m', '30m', '1h', '4h'] as const) {
      expect(chartTime(time, interval, 'America/Mexico_City')).toBe(time - 6 * HOUR);
    }
    const date = utc(2026, 12, 1);
    for (const interval of ['1d', '1w', '1M'] as const) {
      expect(chartTime(date, interval, 'America/Mexico_City')).toBe(date);
      expect(chartTime(date, interval, 'Asia/Kolkata')).toBe(date);
    }
  });
});

describe('placeCandles', () => {
  it('conserva el orden y la posición de cada vela', () => {
    const candles = [
      makeCandle(utc(2026, 12, 1, 14, 30)),
      makeCandle(utc(2026, 12, 1, 14, 35)),
      makeCandle(utc(2026, 12, 1, 14, 40)),
    ];
    expect(placeCandles(candles, '5m', 'America/Mexico_City')).toEqual([
      { time: utc(2026, 12, 1, 8, 30), index: 0 },
      { time: utc(2026, 12, 1, 8, 35), index: 1 },
      { time: utc(2026, 12, 1, 8, 40), index: 2 },
    ]);
  });

  it('las velas diarias van sin desplazar', () => {
    const candles = [makeCandle(utc(2026, 11, 30)), makeCandle(utc(2026, 12, 1))];
    expect(placeCandles(candles, '1d', 'America/Mexico_City').map((p) => p.time)).toEqual([
      utc(2026, 11, 30),
      utc(2026, 12, 1),
    ]);
  });

  it('al retrasar el reloj una hora descarta la hora repetida para mantener el orden', () => {
    // Nueva York retrasa el reloj el 1 de nov de 2026 a las 06:00 UTC (02:00 EDT → 01:00 EST).
    const candles = [
      makeCandle(utc(2026, 11, 1, 5, 0)), // 01:00 EDT
      makeCandle(utc(2026, 11, 1, 5, 30)), // 01:30 EDT
      makeCandle(utc(2026, 11, 1, 6, 0)), // 01:00 EST (repetida)
      makeCandle(utc(2026, 11, 1, 6, 30)), // 01:30 EST (repetida)
      makeCandle(utc(2026, 11, 1, 7, 0)), // 02:00 EST
    ];
    const placed = placeCandles(candles, '30m', 'America/New_York');
    expect(placed.map((p) => p.index)).toEqual([0, 1, 4]);
    const times = placed.map((p) => p.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(new Set(times).size).toBe(times.length);
  });

  it('al adelantar el reloj queda un hueco, sin descartar velas', () => {
    // Nueva York adelanta el 8 de marzo de 2026 a las 07:00 UTC (02:00 EST → 03:00 EDT).
    const candles = [
      makeCandle(utc(2026, 3, 8, 6, 30)), // 01:30 EST
      makeCandle(utc(2026, 3, 8, 7, 0)), // 03:00 EDT
    ];
    const placed = placeCandles(candles, '30m', 'America/New_York');
    expect(placed.map((p) => p.time)).toEqual([utc(2026, 3, 8, 1, 30), utc(2026, 3, 8, 3, 0)]);
  });

  it('sin velas devuelve una lista vacía', () => {
    expect(placeCandles([], '5m', 'UTC')).toEqual([]);
  });
});
