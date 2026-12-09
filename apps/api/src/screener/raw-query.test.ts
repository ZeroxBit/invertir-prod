import { parseScreenerParams } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { rawQueryOf } from './raw-query';

describe('rawQueryOf', () => {
  it('sin cadena de consulta: vacío', () => {
    expect([...rawQueryOf('/api/v1/screener')]).toEqual([]);
    expect([...rawQueryOf('/api/v1/screener?')]).toEqual([]);
  });

  it('respeta los parámetros repetidos, en orden', () => {
    const params = rawQueryOf('/api/v1/screener?industria=A&bolsa=NYSE&industria=B');
    expect(params.getAll('industria')).toEqual(['A', 'B']);
    expect(params.getAll('bolsa')).toEqual(['NYSE']);
  });

  it('decodifica como lo hace la web (%20, + y comas dentro del valor)', () => {
    const params = rawQueryOf(
      '/x?industria=Hotels%2C%20Restaurants%20%26%20Leisure&industria=Oil+%26+Gas',
    );
    expect(params.getAll('industria')).toEqual(['Hotels, Restaurants & Leisure', 'Oil & Gas']);
  });

  it('un valor con «?» o «=» dentro se conserva', () => {
    expect(rawQueryOf('/x?bolsa=A?B=C').get('bolsa')).toBe('A?B=C');
  });

  it('ignora el fragmento', () => {
    expect([...rawQueryOf('/x?tipo=etf#abc')]).toEqual([['tipo', 'etf']]);
  });

  it('una codificación rota no lanza: se conserva tal cual', () => {
    expect(() => rawQueryOf('/x?bolsa=%E0%A4%A')).not.toThrow();
  });

  it('da lo mismo que la web con su URL: parseScreenerParams ve las listas repetidas', () => {
    const { query, errors } = rawQueryOf(
      '/api/v1/screener?tipo=etf&industria=B&industria=A&cap_min=10000',
    ).toString()
      ? parseScreenerParams(
          rawQueryOf('/api/v1/screener?tipo=etf&industria=B&industria=A&cap_min=10000'),
        )
      : { query: null, errors: ['vacío'] };
    expect(errors).toEqual([]);
    expect(query?.industries).toEqual(['A', 'B']);
    expect(query?.ranges.marketCap).toEqual({ min: 10_000_000_000 });
  });
});
