import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import * as indicators from '../src';

interface PackageJson {
  name: string;
  type?: string;
  main: string;
  types: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  exports: Record<string, { types: string; default: string }>;
}

const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as PackageJson;

describe('paquete', () => {
  it('no tiene dependencias en tiempo de ejecución', () => {
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.peerDependencies).toBeUndefined();
  });

  it('es CommonJS y apunta a dist, como @invertir/shared', () => {
    expect(pkg.name).toBe('@invertir/indicators');
    expect(pkg.type).toBeUndefined();
    expect(pkg.main).toBe('dist/index.js');
    expect(pkg.types).toBe('dist/index.d.ts');
    expect(pkg.exports['.']).toEqual({ types: './dist/index.d.ts', default: './dist/index.js' });
  });

  it('exporta exactamente la API pública documentada', () => {
    expect(Object.keys(indicators).sort()).toEqual(
      [
        'PIVOT_METHODS',
        'adx',
        'atr',
        'bollinger',
        'bullBearPower',
        'cci',
        'ema',
        'fromCandles',
        'macd',
        'obv',
        'parabolicSar',
        'pivotPoints',
        'roc',
        'rsi',
        'sma',
        'stochRsi',
        'stochastic',
        'ultimateOscillator',
        'vwap',
        'williamsR',
        'wma',
      ].sort(),
    );
  });
});
