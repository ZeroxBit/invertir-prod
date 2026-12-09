import { defaultScreenerQuery, parseScreenerParams, type ScreenerQuery } from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import {
  activeFilterCount,
  draftFromQuery,
  draftToQuery,
  emptyDraft,
  isEmptyDraft,
  validateDraft,
} from './draft';
import { screenerHref } from './href';

const queryOf = (search: string): ScreenerQuery =>
  parseScreenerParams(new URLSearchParams(search)).query;

describe('borrador de filtros', () => {
  it('un borrador vacío no filtra nada y da la consulta por defecto', () => {
    const draft = emptyDraft();

    expect(isEmptyDraft(draft)).toBe(true);
    expect(draftToQuery(draft, defaultScreenerQuery())).toEqual(defaultScreenerQuery());
  });

  it('el borrador de una URL vuelve a dar la misma URL (ida y vuelta)', () => {
    const search =
      'tipo=etf&bolsa=LSE&bolsa=NASDAQ&industria=Hotels%2C%20Restaurants%20%26%20Leisure&cap_min=10000&cap_max=300000&pe_max=25&div_min=3.5&rsi_min=70&vol_min=1000000&r1m_min=-5&sma50=encima&sma200=debajo&ver=mios';
    const query = queryOf(search);

    const draft = draftFromQuery(query);
    expect(draft.ranges.marketCap).toEqual({ min: '10000', max: '300000' });
    expect(draft.ranges.dividendYield).toEqual({ min: '3.5', max: '' });
    expect(draft.industries).toEqual(['Hotels, Restaurants & Leisure']);
    expect(screenerHref(draftToQuery(draft, query))).toBe(`/screener?${search}`);
  });

  it('aplicar conserva el orden y la vista de la URL', () => {
    const base = queryOf('orden=rsi&dir=asc&vista=tecnico');
    const draft = emptyDraft();
    draft.ranges.pe.max = '20';

    expect(screenerHref(draftToQuery(draft, base))).toBe(
      '/screener?pe_max=20&orden=rsi&dir=asc&vista=tecnico',
    );
  });

  it('los dos tipos a la vez no existen en el borrador; «Todos» no filtra', () => {
    expect(draftFromQuery(queryOf('tipo=accion&tipo=etf')).type).toBe('');
    expect(draftFromQuery(queryOf('tipo=accion')).type).toBe('stock');
  });

  it('los números con espacios se recortan', () => {
    const draft = emptyDraft();
    draft.ranges.rsi.min = ' 70 ';

    expect(screenerHref(draftToQuery(draft, defaultScreenerQuery()))).toBe('/screener?rsi_min=70');
  });
});

describe('validación del borrador', () => {
  it('lo vacío y lo correcto no tienen errores', () => {
    const draft = emptyDraft();
    draft.ranges.pe = { min: '5', max: '25.5' };
    draft.ranges.changePercent = { min: '-10', max: '' };

    expect(validateDraft(draft)).toEqual({});
  });

  it('un número fuera de los límites del registro dice entre qué valores', () => {
    const draft = emptyDraft();
    draft.ranges.rsi.max = '150';
    draft.ranges.pe.min = '-1';

    expect(validateDraft(draft)).toEqual({
      rsi: 'Debe estar entre 0 y 100.',
      pe: 'Debe estar entre 0 y 10,000.',
    });
  });

  it('el volumen debe ser entero y lo que no es un número se rechaza', () => {
    const draft = emptyDraft();
    draft.ranges.volume.min = '1.5';
    draft.ranges.rsi.min = 'abc';

    expect(validateDraft(draft)).toEqual({
      volume: 'Debe ser un número entero.',
      rsi: 'Escribe un número.',
    });
  });

  it('un mínimo mayor que el máximo es un error', () => {
    const draft = emptyDraft();
    draft.ranges.pe = { min: '30', max: '10' };

    expect(validateDraft(draft)).toEqual({ pe: 'El mínimo no puede ser mayor que el máximo.' });
  });
});

describe('filtros activos', () => {
  it('cada grupo del panel cuenta como uno', () => {
    expect(activeFilterCount(defaultScreenerQuery())).toBe(0);
    expect(activeFilterCount(queryOf('orden=rsi&vista=tecnico'))).toBe(0);
    expect(
      activeFilterCount(
        queryOf(
          'tipo=etf&bolsa=A&bolsa=B&industria=X&cap_min=1&cap_max=5&pe_max=3&sma50=encima&ver=mios',
        ),
      ),
    ).toBe(7);
  });
});
