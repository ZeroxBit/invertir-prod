import { INSTRUMENT_TYPES } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import { INSTRUMENT_TYPE_LABELS, indexProxyName } from './labels';

describe('labels', () => {
  it('hay un nombre para cada tipo de instrumento', () => {
    for (const type of INSTRUMENT_TYPES) expect(INSTRUMENT_TYPE_LABELS[type]).toBeTruthy();
    expect(INSTRUMENT_TYPE_LABELS.forex).toBe('Divisa');
    expect(INSTRUMENT_TYPE_LABELS.crypto).toBe('Criptomoneda');
  });

  it('indexProxyName da el índice de SPY, QQQ, DIA e IWM y nada para el resto', () => {
    expect(indexProxyName('SPY')).toBe('S&P 500');
    expect(indexProxyName('QQQ')).toBe('Nasdaq 100');
    expect(indexProxyName('DIA')).toBe('Dow Jones');
    expect(indexProxyName('IWM')).toBe('Russell 2000');
    expect(indexProxyName('AAPL')).toBeUndefined();
    expect(indexProxyName('toString')).toBeUndefined();
  });
});
