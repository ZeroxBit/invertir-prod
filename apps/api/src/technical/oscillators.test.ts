import type { Candle, OscillatorRow } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { evaluateOscillators } from './oscillators';

/** Pruebas con los indicadores REALES (las reglas en sus bordes están en `oscillators.rules.test.ts`). */

const candle = (index: number, close: number, spread = 0.5): Candle => ({
  time: index * 86_400,
  open: close,
  high: close + spread,
  low: close - spread,
  close,
  volume: 1000,
});

/** Serie de `n` velas a partir de una función del índice. */
const series = (n: number, price: (index: number) => number, spread?: number): Candle[] =>
  Array.from({ length: n }, (_unused, i) => candle(i, price(i), spread));

const byId = (rows: OscillatorRow[]) => Object.fromEntries(rows.map((row) => [row.id, row]));

describe('evaluateOscillators con indicadores reales', () => {
  describe('serie plana: valores neutros y ninguna señal de compra ni de venta', () => {
    it.each([100.1, 0.1, 1.0842, 91_234.56789])('en %s', (price) => {
      const rows = byId(evaluateOscillators(series(120, () => price, 0)));

      expect(rows.rsi?.value).toBe(50);
      expect(rows.stochastic?.value).toBe(50);
      expect(rows.stoch_rsi?.value).toBe(50);
      expect(rows.macd?.value).toBe(0);
      expect(rows.adx?.value).toBe(0);
      expect(rows.williams_r?.value).toBe(-50);
      expect(rows.cci?.value).toBe(0);
      expect(rows.roc?.value).toBe(0);
      expect(rows.ultimate_oscillator?.value).toBe(50);
      expect(rows.bull_bear_power?.value).toBeCloseTo(0, 6);
      expect(rows.atr?.value).toBe(0);
      for (const row of Object.values(rows)) {
        expect(['neutral', null]).toContain(row.signal);
        expect(row.signal === 'buy' || row.signal === 'sell').toBe(false);
      }
      expect(rows.atr?.signal).toBeNull();
    });

    it('no hay notas de sobrecompra ni de sobreventa, y el ATR (0 contra su media 0) es "baja"', () => {
      const rows = byId(evaluateOscillators(series(120, () => 100, 0)));

      expect(rows.rsi).not.toHaveProperty('note');
      expect(rows.atr?.note).toBe('Volatilidad baja');
    });

    it('con una serie plana pero con rango (máximos y mínimos fijos) tampoco hay señales', () => {
      const rows = evaluateOscillators(series(120, () => 100, 1));

      for (const row of rows) {
        expect(row.signal === 'buy' || row.signal === 'sell').toBe(false);
      }
    });
  });

  describe('tendencia alcista acelerada', () => {
    const rows = byId(evaluateOscillators(series(200, (i) => 100 + 0.02 * i * i)));

    it('MACD por encima de su señal, ADX > 20 con +DI > −DI y ROC > 0: compras', () => {
      expect(rows.macd?.signal).toBe('buy');
      expect(rows.adx?.signal).toBe('buy');
      expect(rows.adx?.value).toBeGreaterThan(20);
      expect(rows.roc?.value).toBeGreaterThan(0);
    });

    it('el RSI está en sobrecompra, pero sube: no hay venta (la regla exige que baje)', () => {
      expect(rows.rsi?.value).toBeGreaterThan(70);
      expect(rows.rsi?.note).toBe('Sobrecompra');
      expect(rows.rsi?.signal).toBe('neutral');
    });

    it('el Ultimate Oscillator > 70 es compra', () => {
      expect(rows.ultimate_oscillator?.value).toBeGreaterThan(70);
      expect(rows.ultimate_oscillator?.signal).toBe('buy');
    });
  });

  describe('tendencia bajista acelerada', () => {
    const rows = byId(evaluateOscillators(series(200, (i) => 1000 - 0.02 * i * i)));

    it('MACD por debajo de su señal y ADX > 20 con −DI > +DI: ventas', () => {
      expect(rows.macd?.signal).toBe('sell');
      expect(rows.adx?.signal).toBe('sell');
    });

    it('el RSI está en sobreventa, pero baja: no hay compra', () => {
      expect(rows.rsi?.value).toBeLessThan(30);
      expect(rows.rsi?.note).toBe('Sobreventa');
      expect(rows.rsi?.signal).toBe('neutral');
    });

    it('el Ultimate Oscillator < 30 es venta', () => {
      expect(rows.ultimate_oscillator?.signal).toBe('sell');
    });
  });

  describe('pocas velas: lo que no tiene datos queda sin valor ni señal', () => {
    it('con 10 velas ningún indicador tiene datos', () => {
      const rows = evaluateOscillators(series(10, (i) => 100 + i));

      for (const row of rows) {
        expect(row.value).toBeNull();
        expect(row.signal).toBeNull();
      }
    });

    it('con 20 velas hay RSI y ATR, pero todavía no ADX ni StochRSI ni MACD', () => {
      const rows = byId(evaluateOscillators(series(20, (i) => 100 + Math.sin(i) * 3)));

      expect(rows.rsi?.value).not.toBeNull();
      expect(rows.atr?.value).not.toBeNull();
      expect(rows.macd?.value).toBeNull();
      expect(rows.adx?.value).toBeNull();
      expect(rows.stoch_rsi?.value).toBeNull();
    });

    it('con 300 velas (el máximo) todos los indicadores tienen valor', () => {
      const rows = evaluateOscillators(series(300, (i) => 100 + Math.sin(i / 5) * 10 + i * 0.05));

      for (const row of rows) {
        expect(row.value).not.toBeNull();
        expect(Number.isFinite(row.value)).toBe(true);
      }
    });

    it('sin velas, una lista vacía', () => {
      expect(evaluateOscillators([])).toEqual([]);
    });
  });

  describe('serie con volatilidad que cambia: nota del ATR', () => {
    it('"Volatilidad alta" si el último tramo es más agitado que los 50 anteriores', () => {
      const candles = [
        ...series(100, () => 100, 0.5),
        ...series(10, () => 100, 5).map((c, i) => ({ ...c, time: (100 + i) * 86_400 })),
      ];

      expect(byId(evaluateOscillators(candles)).atr?.note).toBe('Volatilidad alta');
    });

    it('"Volatilidad baja" si el último tramo es más tranquilo', () => {
      const candles = [
        ...series(100, () => 100, 5),
        ...series(20, () => 100, 0.1).map((c, i) => ({ ...c, time: (100 + i) * 86_400 })),
      ];

      expect(byId(evaluateOscillators(candles)).atr?.note).toBe('Volatilidad baja');
    });
  });

  it('los valores salen redondeados (osciladores 4 decimales, escala del precio 6) y son números finitos', () => {
    const rows = evaluateOscillators(
      series(150, (i) => 50 + Math.sin(i / 3) * 7 + Math.cos(i / 7)),
    );

    for (const row of rows) {
      expect(row.value).not.toBeNull();
      const decimals = (row.value as number).toString().split('.')[1]?.length ?? 0;
      expect(decimals).toBeLessThanOrEqual(6);
    }
    expect(
      Object.fromEntries(rows.map((row) => [row.id, row.value]))
        .rsi?.toString()
        .split('.')[1]?.length ?? 0,
    ).toBeLessThanOrEqual(4);
  });
});
