import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import * as alerts from '../src';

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
  it('solo depende de shared e indicators', () => {
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual([
      '@invertir/indicators',
      '@invertir/shared',
    ]);
  });

  it('es CommonJS y apunta a dist, como el resto de paquetes', () => {
    expect(pkg.name).toBe('@invertir/alerts');
    expect(pkg.type).toBeUndefined();
    expect(pkg.main).toBe('dist/index.js');
    expect(pkg.types).toBe('dist/index.d.ts');
    expect(pkg.exports['.']).toEqual({ types: './dist/index.d.ts', default: './dist/index.js' });
  });

  it('exporta exactamente la API pública documentada', () => {
    expect(Object.keys(alerts).sort()).toEqual([
      'closesNeeded',
      'evaluateAlert',
      'initialArming',
      'observeAlert',
      'withCurrentSession',
    ]);
  });
});
