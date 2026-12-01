import { describe, expect, it } from 'vitest';
import { candleEnd, mergeCandles, mergeQuote } from './merge';
import { makeCandle, utc } from './test-helpers';

const QUOTE_TIME = (minute: number) => new Date(utc(2026, 12, 1, 15, minute) * 1000).toISOString();

describe('candleEnd', () => {
  it('suma la duración del intervalo', () => {
    const start = utc(2026, 12, 1, 15, 0);
    expect(candleEnd(start, '1m')).toBe(start + 60);
    expect(candleEnd(start, '5m')).toBe(start + 300);
    expect(candleEnd(start, '4h')).toBe(start + 14_400);
    expect(candleEnd(utc(2026, 12, 1), '1d')).toBe(utc(2026, 12, 2));
    expect(candleEnd(utc(2026, 11, 30), '1w')).toBe(utc(2026, 12, 7));
  });

  it('la vela mensual termina el primer día del mes siguiente (UTC)', () => {
    expect(candleEnd(utc(2026, 2, 1), '1M')).toBe(utc(2026, 3, 1));
    expect(candleEnd(utc(2026, 12, 1), '1M')).toBe(utc(2027, 1, 1));
  });
});

describe('mergeQuote', () => {
  const candle = makeCandle(utc(2026, 12, 1, 15, 0), { open: 100, high: 102, low: 99, close: 101 });

  it('actualiza el cierre con el precio y deja el máximo y el mínimo si no los supera', () => {
    expect(mergeQuote(candle, { price: 100.5, updatedAt: QUOTE_TIME(2) }, '5m')).toEqual({
      ...candle,
      close: 100.5,
    });
  });

  it('amplía el máximo si el precio lo supera y el mínimo si baja de él', () => {
    expect(mergeQuote(candle, { price: 103, updatedAt: QUOTE_TIME(1) }, '5m')).toEqual({
      ...candle,
      close: 103,
      high: 103,
    });
    expect(mergeQuote(candle, { price: 98.2, updatedAt: QUOTE_TIME(1) }, '5m')).toEqual({
      ...candle,
      close: 98.2,
      low: 98.2,
    });
  });

  it('no modifica la vela original', () => {
    const copy = { ...candle };
    mergeQuote(candle, { price: 110, updatedAt: QUOTE_TIME(1) }, '5m');
    expect(candle).toEqual(copy);
  });

  it('devuelve null si la cotización es anterior al inicio de la vela', () => {
    expect(mergeQuote(candle, { price: 105, updatedAt: QUOTE_TIME(-1) }, '5m')).toBeNull();
  });

  it('devuelve null si es de la vela siguiente (a partir del fin del intervalo)', () => {
    expect(mergeQuote(candle, { price: 105, updatedAt: QUOTE_TIME(4) }, '5m')).not.toBeNull();
    expect(mergeQuote(candle, { price: 105, updatedAt: QUOTE_TIME(5) }, '5m')).toBeNull();
    expect(mergeQuote(candle, { price: 105, updatedAt: QUOTE_TIME(9) }, '5m')).toBeNull();
  });

  it('una cotización de hoy no cambia la vela diaria de ayer', () => {
    const yesterday = makeCandle(utc(2026, 11, 30));
    const today = new Date(utc(2026, 12, 1, 15) * 1000).toISOString();
    expect(mergeQuote(yesterday, { price: 150, updatedAt: today }, '1d')).toBeNull();
    const sameDay = new Date(utc(2026, 11, 30, 20) * 1000).toISOString();
    expect(mergeQuote(yesterday, { price: 150, updatedAt: sameDay }, '1d')?.close).toBe(150);
  });

  it('devuelve null si no hay nada que cambiar', () => {
    expect(mergeQuote(candle, { price: 101, updatedAt: QUOTE_TIME(1) }, '5m')).toBeNull();
  });

  it('devuelve null con un precio o una fecha inválidos', () => {
    expect(mergeQuote(candle, { price: Number.NaN, updatedAt: QUOTE_TIME(1) }, '5m')).toBeNull();
    expect(mergeQuote(candle, { price: 105, updatedAt: 'ayer' }, '5m')).toBeNull();
  });
});

describe('mergeCandles', () => {
  const t = (minute: number) => utc(2026, 12, 1, 15, minute);
  const existing = [
    makeCandle(t(0), { close: 101 }),
    makeCandle(t(5), { close: 102 }),
    makeCandle(t(10), { close: 103 }),
  ];

  it('sustituye la vela con el mismo time y la marca como modificada', () => {
    const update = makeCandle(t(10), { close: 105, high: 106 });
    const { candles, changed } = mergeCandles(existing, [update]);
    expect(candles).toHaveLength(3);
    expect(candles[2]).toEqual(update);
    expect(changed).toEqual([update]);
  });

  it('añade una vela nueva al final (cuando cambia el bucket)', () => {
    const next = makeCandle(t(15), { close: 104 });
    const { candles, changed } = mergeCandles(existing, [existing[2]!, next]);
    expect(candles.map((c) => c.time)).toEqual([t(0), t(5), t(10), t(15)]);
    expect(changed).toEqual([next]);
  });

  it('con velas idénticas no cambia nada', () => {
    const { candles, changed } = mergeCandles(existing, structuredClone(existing));
    expect(candles).toEqual(existing);
    expect(changed).toEqual([]);
  });

  it('procesa las velas recibidas en orden aunque lleguen desordenadas', () => {
    const a = makeCandle(t(15));
    const b = makeCandle(t(20));
    const { candles, changed } = mergeCandles(existing, [b, a]);
    expect(candles.slice(-2)).toEqual([a, b]);
    expect(changed).toEqual([a, b]);
  });

  it('descarta las velas anteriores a la primera y las intermedias que no existen', () => {
    const sparse = [makeCandle(t(0)), makeCandle(t(10))];
    const { candles, changed } = mergeCandles(sparse, [makeCandle(t(-5)), makeCandle(t(5))]);
    expect(candles.map((c) => c.time)).toEqual([t(0), t(10)]);
    expect(changed).toEqual([]);
  });

  it('parte de una lista vacía', () => {
    const incoming = [makeCandle(t(0)), makeCandle(t(5))];
    const { candles, changed } = mergeCandles([], incoming);
    expect(candles).toEqual(incoming);
    expect(changed).toEqual(incoming);
  });

  it('no modifica los argumentos', () => {
    const copy = structuredClone(existing);
    mergeCandles(existing, [makeCandle(t(10), { close: 999 }), makeCandle(t(15))]);
    expect(existing).toEqual(copy);
  });
});
