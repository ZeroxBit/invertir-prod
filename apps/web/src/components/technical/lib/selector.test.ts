import { TECHNICAL_TIMEFRAMES } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import { makeSummary, makeTally } from '../test-fixtures';
import { DAILY_ONLY_REASON, NO_CANDLES_REASON, buildSelectorItems } from './selector';

describe('buildSelectorItems', () => {
  it('devuelve siempre las 8 temporalidades en orden y con su etiqueta', () => {
    const items = buildSelectorItems(makeSummary(), true);

    expect(items.map((item) => item.interval)).toEqual([...TECHNICAL_TIMEFRAMES]);
    expect(items.map((item) => item.label)).toEqual([
      '5 min',
      '15 min',
      '30 min',
      '1 h',
      '4 h',
      'Diario',
      'Semanal',
      'Mensual',
    ]);
  });

  it('cada temporalidad lleva su señal global del resumen', () => {
    const strong = makeTally({ signal: 'strong_sell', score: -0.7 });
    const items = buildSelectorItems(makeSummary([], { '1h': strong }), true);

    expect(items.find((item) => item.interval === '1h')?.overall).toBe(strong);
    expect(items.find((item) => item.interval === '1d')?.overall?.signal).toBe('buy');
    expect(items.every((item) => item.available)).toBe(true);
  });

  it('deshabilita las que el resumen da como no disponibles, con el motivo', () => {
    const items = buildSelectorItems(makeSummary(['5m', '1M']), true);

    for (const interval of ['5m', '1M']) {
      expect(items.find((item) => item.interval === interval)).toMatchObject({
        available: false,
        reason: NO_CANDLES_REASON,
        overall: null,
      });
    }
    expect(items.filter((item) => !item.available)).toHaveLength(2);
  });

  it('un instrumento sin datos intradía (CSPX.L) deshabilita las 5 intradía con su motivo', () => {
    const items = buildSelectorItems(makeSummary(['5m', '15m', '30m', '1h', '4h']), false);

    expect(items.filter((item) => !item.available).map((item) => item.interval)).toEqual([
      '5m',
      '15m',
      '30m',
      '1h',
      '4h',
    ]);
    expect(items[0]?.reason).toBe(DAILY_ONLY_REASON);
    expect(items.filter((item) => item.available).map((item) => item.interval)).toEqual([
      '1d',
      '1w',
      '1M',
    ]);
  });

  it('sin resumen (la API no lo dio) solo deshabilita las intradía de un instrumento sin ellas', () => {
    const withIntraday = buildSelectorItems(null, true);
    expect(withIntraday.every((item) => item.available && item.overall === null)).toBe(true);

    const daily = buildSelectorItems(null, false);
    expect(daily.filter((item) => !item.available)).toHaveLength(5);
    expect(daily.filter((item) => item.available)).toHaveLength(3);
  });
});
