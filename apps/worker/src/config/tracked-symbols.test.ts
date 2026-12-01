import { IRISH_ETFS } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import { computeTrackedSymbols } from './tracked-symbols';

const IRISH_SYMBOLS = IRISH_ETFS.map((entry) => entry.instrument.symbol);

describe('computeTrackedSymbols', () => {
  it('une los símbolos pedidos con todos los ETF irlandeses', () => {
    const { symbols, warnings } = computeTrackedSymbols(['AAPL', 'EUR/USD'], true, 'live');

    expect(symbols).toEqual(['AAPL', 'EUR/USD', ...IRISH_SYMBOLS]);
    expect(IRISH_SYMBOLS).toContain('CSPX.L');
    expect(IRISH_SYMBOLS).toContain('SXR8.DE');
    expect(warnings).toEqual([]);
  });

  it('con TRACK_IRISH_ETFS=false solo deja los pedidos', () => {
    expect(computeTrackedSymbols(['AAPL'], false, 'live').symbols).toEqual(['AAPL']);
  });

  it('conserva un irlandés pedido a mano aunque TRACK_IRISH_ETFS sea false', () => {
    expect(computeTrackedSymbols(['AAPL', 'CSPX.L'], false, 'mock').symbols).toEqual([
      'AAPL',
      'CSPX.L',
    ]);
  });

  it('no repite los símbolos', () => {
    const { symbols } = computeTrackedSymbols(['CSPX.L', 'AAPL'], true, 'mock');

    expect(symbols[0]).toBe('CSPX.L');
    expect(new Set(symbols).size).toBe(symbols.length);
    expect(symbols).toHaveLength(IRISH_SYMBOLS.length + 1);
  });

  it('con twelvedata descarta los irlandeses (pedidos y automáticos) y avisa de los pedidos', () => {
    const { symbols, warnings } = computeTrackedSymbols(['AAPL', 'IWDA.L'], true, 'twelvedata');

    expect(symbols).toEqual(['AAPL']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('IWDA.L');
  });

  it('con twelvedata no avisa de los irlandeses automáticos', () => {
    const { symbols, warnings } = computeTrackedSymbols(['AAPL'], true, 'twelvedata');

    expect(symbols).toEqual(['AAPL']);
    expect(warnings).toEqual([]);
  });
});
