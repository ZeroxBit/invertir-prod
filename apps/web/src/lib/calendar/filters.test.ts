import { describe, expect, it } from 'vitest';
import { filterItems } from './filters';
import { makeEarning } from './test-fixtures';

const none = {
  epsEstimate: null,
  epsActual: null,
  revenueEstimate: null,
  revenueActual: null,
} as const;

const items = [
  makeEarning('BIG', { mine: true }),
  makeEarning('EPSONLY', { revenueEstimate: null }),
  makeEarning('REVONLY', { epsEstimate: null }),
  makeEarning('DONE', { ...none, epsActual: 0.4, revenueActual: 10 }),
  makeEarning('TINY', none),
  makeEarning('TINY2', none),
  makeEarning('MINE_TINY', { ...none, mine: true }),
];

const symbols = (list: { symbol: string }[]) => list.map((item) => item.symbol);

describe('filterItems', () => {
  it('por defecto oculta las empresas sin BPA ni ingresos (estimados o reales)', () => {
    const { visible } = filterItems(items, { mineOnly: false, includeAll: false });

    expect(symbols(visible)).toEqual(['BIG', 'EPSONLY', 'REVONLY', 'DONE', 'MINE_TINY']);
  });

  it('una empresa con solo resultados reales (sin estimaciones) se enseña', () => {
    const { visible } = filterItems([items[3]!], { mineOnly: false, includeAll: false });

    expect(symbols(visible)).toEqual(['DONE']);
  });

  it('incluir las de sin estimaciones las enseña todas, en el mismo orden', () => {
    const { visible } = filterItems(items, { mineOnly: false, includeAll: true });

    expect(symbols(visible)).toEqual(symbols(items));
  });

  it('cuenta las que oculta, que no son mis valores (aunque se incluyan)', () => {
    expect(filterItems(items, { mineOnly: false, includeAll: false }).withoutFigures).toBe(2);
    expect(filterItems(items, { mineOnly: false, includeAll: true }).withoutFigures).toBe(2);
  });

  it('mis valores nunca se ocultan por no tener estimaciones', () => {
    const { visible } = filterItems(items, { mineOnly: false, includeAll: false });

    expect(symbols(visible)).toContain('MINE_TINY');
  });

  it('"Mis valores" deja solo los marcados por la API, con o sin estimaciones', () => {
    const result = filterItems(items, { mineOnly: true, includeAll: false });

    expect(symbols(result.visible)).toEqual(['BIG', 'MINE_TINY']);
    expect(result.withoutFigures).toBe(0);
  });

  it('sin empresas no hay nada que contar', () => {
    expect(filterItems([], { mineOnly: false, includeAll: false })).toEqual({
      visible: [],
      withoutFigures: 0,
    });
  });
});
