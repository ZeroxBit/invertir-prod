import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import Decimal from 'decimal.js';
import { describe, expect, it } from 'vitest';

import * as portfolio from '../src';

interface PackageJson {
  name: string;
  type?: string;
  main: string;
  types: string;
  dependencies?: Record<string, string>;
  exports: Record<string, { types: string; default: string }>;
}

const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as PackageJson;

describe('paquete', () => {
  it('solo depende de shared y de decimal.js', () => {
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual(['@invertir/shared', 'decimal.js']);
  });

  it('es CommonJS y apunta a dist, como el resto de paquetes', () => {
    expect(pkg.name).toBe('@invertir/portfolio');
    expect(pkg.type).toBeUndefined();
    expect(pkg.main).toBe('dist/index.js');
    expect(pkg.types).toBe('dist/index.d.ts');
    expect(pkg.exports['.']).toEqual({ types: './dist/index.d.ts', default: './dist/index.js' });
  });

  it('exporta exactamente la API pública documentada', () => {
    expect(Object.keys(portfolio).sort()).toEqual([
      'DUST_QUANTITY',
      'FX_MAX_AGE_DAYS',
      'HISTORY_MAX_PRICE_AGE_DAYS',
      'computeHistory',
      'computePortfolio',
      'createFxTable',
      'openQuantities',
      'sortLedger',
      'validateLedger',
    ]);
  });

  it('no toca la configuración global de decimal.js', () => {
    portfolio.computePortfolio({
      transactions: [],
      instruments: [],
      quotes: new Map(),
      fx: portfolio.createFxTable({ daily: {}, current: {} }),
      currency: 'USD',
    });
    expect(Decimal.precision).toBe(20); // el valor por defecto de la librería (el del paquete es 40)
  });
});
