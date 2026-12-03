import { IRISH_ETFS } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import { computeTrackedSymbols, withFavorites } from './tracked-symbols';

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

describe('withFavorites', () => {
  const base = ['AAPL', 'EUR/USD', 'CSPX.L'];

  it('une los seguidos de la configuración con los favoritos, sin repetir y en orden', () => {
    const { symbols, warnings } = withFavorites(base, ['AMD', 'AAPL', 'KO'], 'live');

    expect(symbols).toEqual(['AAPL', 'EUR/USD', 'CSPX.L', 'AMD', 'KO']);
    expect(warnings).toEqual([]);
  });

  it('sin favoritos devuelve los de la configuración', () => {
    expect(withFavorites(base, [], 'mock').symbols).toEqual(base);
  });

  it('quitar un favorito deja los de la configuración (TRACKED_SYMBOLS e irlandeses)', () => {
    const withAmd = withFavorites(base, ['AMD', 'AAPL', 'CSPX.L'], 'live').symbols;
    const withoutFavorites = withFavorites(base, [], 'live').symbols;

    expect(withAmd).toContain('AMD');
    expect(withoutFavorites).not.toContain('AMD');
    // AAPL y CSPX.L siguen en la configuración aunque se hayan desmarcado como favoritos.
    expect(withoutFavorites).toEqual(expect.arrayContaining(['AAPL', 'CSPX.L']));
  });

  it('con twelvedata los ETF irlandeses favoritos se descartan con aviso', () => {
    const { symbols, warnings } = withFavorites(
      ['AAPL'],
      ['CSPX.L', 'AMD', 'VUSA.L'],
      'twelvedata',
    );

    expect(symbols).toEqual(['AAPL', 'AMD']);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain('CSPX.L');
    expect(warnings[1]).toContain('VUSA.L');
  });

  it.each(['mock', 'live'] as const)('con %s los irlandeses favoritos sí se siguen', (provider) => {
    const { symbols, warnings } = withFavorites(['AAPL'], ['CSPX.L'], provider);

    expect(symbols).toEqual(['AAPL', 'CSPX.L']);
    expect(warnings).toEqual([]);
  });
});
