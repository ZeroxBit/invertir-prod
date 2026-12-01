import { INSTRUMENT_TYPES, INTRADAY_TIMEFRAMES } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  US_SESSION_ORIGIN,
  US_SESSION_TIMEZONE,
  UTC_ORIGIN,
  planCandles,
  provisionalTimezoneFor,
  usesUsSessionAlignment,
} from './candle-plan';

describe('planCandles', () => {
  it('lee 1m y 1d directamente de su tabla', () => {
    expect(planCandles('1m', 'stock')).toEqual({ kind: 'direct', source: 'candles_1m' });
    expect(planCandles('1d', 'stock')).toEqual({ kind: 'direct', source: 'candles_1d' });
    expect(planCandles('1m', 'forex')).toEqual({ kind: 'direct', source: 'candles_1m' });
  });

  it.each([
    ['5m', '5 minutes'],
    ['15m', '15 minutes'],
    ['30m', '30 minutes'],
    ['1h', '1 hour'],
    ['4h', '4 hours'],
  ] as const)('calcula %s desde candles_1m con buckets de %s', (interval, width) => {
    expect(planCandles(interval, 'stock')).toMatchObject({
      kind: 'bucket',
      source: 'candles_1m',
      width,
    });
  });

  it.each(['stock', 'etf', 'index', 'bond'] as const)(
    'ancla las velas intradía de %s a las 09:30 de Nueva York',
    (type) => {
      for (const interval of INTRADAY_TIMEFRAMES.filter((tf) => tf !== '1m')) {
        expect(planCandles(interval, type)).toMatchObject({
          timezone: US_SESSION_TIMEZONE,
          origin: US_SESSION_ORIGIN,
        });
      }
    },
  );

  it.each(['forex', 'crypto', 'commodity'] as const)(
    'alinea las velas intradía de %s a UTC',
    (type) => {
      for (const interval of INTRADAY_TIMEFRAMES.filter((tf) => tf !== '1m')) {
        expect(planCandles(interval, type)).toMatchObject({
          timezone: 'UTC',
          origin: UTC_ORIGIN,
        });
      }
    },
  );

  it.each([
    ['1w', '1 week'],
    ['1M', '1 month'],
  ] as const)('calcula %s desde candles_1d en UTC con buckets de %s', (interval, width) => {
    for (const type of INSTRUMENT_TYPES) {
      expect(planCandles(interval, type)).toEqual({
        kind: 'bucket',
        source: 'candles_1d',
        width,
        timezone: 'UTC',
        origin: UTC_ORIGIN,
      });
    }
  });

  it('el origen de la sesión son las 09:30 de Nueva York de un lunes (14:30 UTC en invierno)', () => {
    const origin = new Date(US_SESSION_ORIGIN);

    expect(origin.getUTCDay()).toBe(1); // lunes
    expect(origin.getUTCMonth()).toBe(0); // enero: horario de invierno (UTC-5)
    expect(origin.getUTCHours()).toBe(14);
    expect(origin.getUTCMinutes()).toBe(30);
    expect(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: US_SESSION_TIMEZONE,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).format(origin),
    ).toBe('09:30');
  });

  it('el origen en UTC es un lunes y día 1 de mes (semanas en lunes y meses en día 1)', () => {
    const origin = new Date(UTC_ORIGIN);

    expect(origin.getUTCDay()).toBe(1);
    expect(origin.getUTCDate()).toBe(1);
    expect(origin.getUTCHours()).toBe(0);
  });
});

describe('usesUsSessionAlignment', () => {
  it('solo divisas, cripto y materias primas se alinean a UTC', () => {
    expect(INSTRUMENT_TYPES.filter((type) => !usesUsSessionAlignment(type))).toEqual([
      'forex',
      'crypto',
      'commodity',
    ]);
  });
});

describe('provisionalTimezoneFor', () => {
  it.each(['stock', 'etf', 'index', 'bond'] as const)(
    '%s: la fecha de la sesión es la de Nueva York',
    (type) => {
      expect(provisionalTimezoneFor(type)).toBe('America/New_York');
    },
  );

  it.each(['forex', 'crypto', 'commodity'] as const)(
    '%s: la fecha de la sesión es la UTC',
    (type) => {
      expect(provisionalTimezoneFor(type)).toBe('UTC');
    },
  );

  it('es la misma regla de alineación que las velas intradía', () => {
    for (const type of INSTRUMENT_TYPES) {
      expect(provisionalTimezoneFor(type) === 'America/New_York').toBe(
        usesUsSessionAlignment(type),
      );
    }
  });
});

describe('planCandles: vela diaria provisional', () => {
  it('sin pedirla (por defecto) ningún plan la lleva', () => {
    for (const interval of ['1m', '5m', '1h', '4h', '1d', '1w', '1M'] as const) {
      expect(planCandles(interval, 'stock')).not.toHaveProperty('provisionalTimezone');
    }
  });

  it('1d la lleva como plan directo sobre candles_1d', () => {
    expect(planCandles('1d', 'stock', true)).toEqual({
      kind: 'direct',
      source: 'candles_1d',
      provisionalTimezone: 'America/New_York',
    });
    expect(planCandles('1d', 'forex', true)).toEqual({
      kind: 'direct',
      source: 'candles_1d',
      provisionalTimezone: 'UTC',
    });
  });

  it.each(['1w', '1M'] as const)('%s la lleva y conserva su bucket en UTC', (interval) => {
    expect(planCandles(interval, 'etf', true)).toMatchObject({
      kind: 'bucket',
      source: 'candles_1d',
      timezone: 'UTC',
      origin: UTC_ORIGIN,
      provisionalTimezone: 'America/New_York',
    });
  });

  it.each(['1m', '5m', '15m', '30m', '1h', '4h'] as const)(
    '%s nunca la lleva, aunque se pida: no lee de candles_1d',
    (interval) => {
      expect(planCandles(interval, 'stock', true)).not.toHaveProperty('provisionalTimezone');
    },
  );
});
