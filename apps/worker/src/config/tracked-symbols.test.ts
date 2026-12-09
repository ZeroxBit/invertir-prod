import { IRISH_ETFS } from '@invertir/market-data';
import { describe, expect, it } from 'vitest';

import { computeTrackedSymbols, withSources } from './tracked-symbols';

const IRISH_SYMBOLS = IRISH_ETFS.map((entry) => entry.instrument.symbol);

describe('computeTrackedSymbols', () => {
  it('une los símbolos pedidos con todos los ETF irlandeses', () => {
    const { symbols, warnings } = computeTrackedSymbols(['AAPL', 'EUR/USD'], true, 'live');

    expect(symbols).toEqual(['AAPL', 'EUR/USD', ...IRISH_SYMBOLS]);
    expect(IRISH_SYMBOLS).toContain('CSPX.L');
    expect(IRISH_SYMBOLS).toContain('EXUS.DE');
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

describe('withSources', () => {
  const base = ['AAPL', 'EUR/USD', 'CSPX.L'];
  const favorites = (symbols: string[]) => ({ label: 'favorito', symbols });
  const positions = (symbols: string[]) => ({ label: 'posición abierta', symbols });
  const alerts = (symbols: string[]) => ({ label: 'alerta activa', symbols });

  it('une los seguidos de la configuración con los favoritos, sin repetir y en orden', () => {
    const { symbols, warnings } = withSources(base, [favorites(['AMD', 'AAPL', 'KO'])], 'live');

    expect(symbols).toEqual(['AAPL', 'EUR/USD', 'CSPX.L', 'AMD', 'KO']);
    expect(warnings).toEqual([]);
  });

  it('une configuración, favoritos, posiciones y alertas, sin repetir y en ese orden', () => {
    const { symbols, warnings } = withSources(
      base,
      [favorites(['AMD', 'KO']), positions(['KO', 'MSFT', 'AAPL']), alerts(['NVDA', 'AMD'])],
      'live',
    );

    expect(symbols).toEqual(['AAPL', 'EUR/USD', 'CSPX.L', 'AMD', 'KO', 'MSFT', 'NVDA']);
    expect(warnings).toEqual([]);
  });

  it('sin orígenes devuelve los de la configuración', () => {
    expect(withSources(base, [], 'mock').symbols).toEqual(base);
    expect(withSources(base, [favorites([]), positions([]), alerts([])], 'mock').symbols).toEqual(
      base,
    );
  });

  it('quitar un favorito deja los de la configuración (TRACKED_SYMBOLS e irlandeses)', () => {
    const withAmd = withSources(base, [favorites(['AMD', 'AAPL', 'CSPX.L'])], 'live').symbols;
    const withoutFavorites = withSources(base, [favorites([])], 'live').symbols;

    expect(withAmd).toContain('AMD');
    expect(withoutFavorites).not.toContain('AMD');
    // AAPL y CSPX.L siguen en la configuración aunque se hayan desmarcado como favoritos.
    expect(withoutFavorites).toEqual(expect.arrayContaining(['AAPL', 'CSPX.L']));
  });

  it('con twelvedata los ETF irlandeses de la BD se descartan con aviso que dice de qué origen vienen', () => {
    const { symbols, warnings } = withSources(
      ['AAPL'],
      [favorites(['CSPX.L', 'AMD']), positions(['VUSA.L']), alerts(['CSPX.L'])],
      'twelvedata',
    );

    expect(symbols).toEqual(['AAPL', 'AMD']);
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain('CSPX.L (favorito)');
    expect(warnings[1]).toContain('VUSA.L (posición abierta)');
    expect(warnings[2]).toContain('CSPX.L (alerta activa)');
  });

  it.each(['mock', 'live'] as const)('con %s los irlandeses de la BD sí se siguen', (provider) => {
    const { symbols, warnings } = withSources(
      ['AAPL'],
      [favorites(['CSPX.L']), positions(['VUSA.L'])],
      provider,
    );

    expect(symbols).toEqual(['AAPL', 'CSPX.L', 'VUSA.L']);
    expect(warnings).toEqual([]);
  });
});
