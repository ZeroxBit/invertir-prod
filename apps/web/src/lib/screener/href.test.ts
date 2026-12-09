import {
  defaultScreenerQuery,
  parseScreenerParams,
  serializeScreenerParams,
  type ScreenerQuery,
} from '@invertir/shared';
import { describe, expect, it } from 'vitest';
import {
  SCREENER_PATH,
  filtersKey,
  hrefFromParams,
  nextSort,
  screenerHref,
  sortHref,
  viewHref,
  withoutFilters,
} from './href';

const parse = (search: string) => parseScreenerParams(new URLSearchParams(search));

/** La consulta de una URL, tal como la lee la página. */
const queryOf = (search: string): ScreenerQuery => parse(search).query;

describe('URL y consulta, con el analizador de shared', () => {
  it('sin parámetros es la ruta a secas', () => {
    expect(screenerHref(defaultScreenerQuery())).toBe(SCREENER_PATH);
    expect(hrefFromParams('')).toBe('/screener');
    expect(hrefFromParams('tipo=etf')).toBe('/screener?tipo=etf');
  });

  it('lo que sale de la URL da la misma URL al escribirlo (ida y vuelta)', () => {
    const search =
      'tipo=accion&bolsa=NASDAQ&cap_min=10000&pe_max=25&sma50=encima&ver=mios&orden=rsi&dir=asc&vista=tecnico';
    const query = queryOf(search);

    expect(screenerHref(query)).toBe(`/screener?${search}`);
    expect(queryOf(screenerHref(query).split('?')[1] ?? '')).toEqual(query);
  });

  it('la capitalización va en millones en la URL y en dólares en la consulta', () => {
    const query = queryOf('cap_min=200000');

    expect(query.ranges.marketCap?.min).toBe(200_000_000_000);
    expect(screenerHref(query)).toBe('/screener?cap_min=200000');
  });

  it('una industria con comas, espacios y «&» viaja codificada y vuelve igual', () => {
    const industry = 'Hotels, Restaurants & Leisure';
    const query = { ...defaultScreenerQuery(), industries: [industry, 'Software'] };

    const href = screenerHref(query);
    expect(href).toBe(
      '/screener?industria=Hotels%2C%20Restaurants%20%26%20Leisure&industria=Software',
    );
    expect(queryOf(href.split('?')[1] ?? '').industries).toEqual([industry, 'Software']);
  });

  it('lo inválido se ignora sin romper: la consulta sale con lo válido', () => {
    const { query, errors } = parse('cap_min=abc&pe_max=25&tipo=bono&nada=1&orden=raro');

    expect(errors.length).toBeGreaterThan(0);
    expect(screenerHref(query)).toBe('/screener?pe_max=25');
  });
});

describe('orden', () => {
  it('una columna nueva empieza en su dirección por defecto: el texto de la A a la Z, lo demás de mayor a menor', () => {
    const sort = { field: 'marketCap', dir: 'desc' } as const;

    expect(nextSort(sort, 'symbol')).toEqual({ field: 'symbol', dir: 'asc' });
    expect(nextSort(sort, 'rsi')).toEqual({ field: 'rsi', dir: 'desc' });
    expect(nextSort(sort, 'distanceFromHigh')).toEqual({ field: 'distanceFromHigh', dir: 'desc' });
  });

  it('pulsar la columna activa invierte la dirección', () => {
    expect(nextSort({ field: 'rsi', dir: 'desc' }, 'rsi')).toEqual({ field: 'rsi', dir: 'asc' });
    expect(nextSort({ field: 'rsi', dir: 'asc' }, 'rsi')).toEqual({ field: 'rsi', dir: 'desc' });
  });

  it('el enlace conserva los filtros y la vista y cambia orden y dir', () => {
    const query = queryOf('cap_min=1000&vista=tecnico');

    expect(sortHref(query, 'rsi')).toBe('/screener?cap_min=1000&orden=rsi&vista=tecnico');
    expect(sortHref(queryOf('orden=rsi'), 'rsi')).toBe('/screener?orden=rsi&dir=asc');
    // Capitalización de mayor a menor es el orden por defecto: no se escribe.
    expect(sortHref(queryOf('orden=rsi'), 'marketCap')).toBe('/screener');
    expect(sortHref(queryOf('cap_min=1000'), 'marketCap')).toBe('/screener?cap_min=1000&dir=asc');
  });
});

describe('vista', () => {
  it('cambia vista y conserva filtros y orden; «resumen» no se escribe', () => {
    const query = queryOf('pe_max=20&orden=pe&dir=asc');

    expect(viewHref(query, 'rendimiento')).toBe(
      '/screener?pe_max=20&orden=pe&dir=asc&vista=rendimiento',
    );
    expect(viewHref(queryOf('pe_max=20&vista=tecnico'), 'resumen')).toBe('/screener?pe_max=20');
  });
});

describe('filtros', () => {
  it('withoutFilters quita los filtros y conserva el orden y la vista', () => {
    const query = queryOf('tipo=etf&cap_min=5&ver=mios&orden=rsi&vista=tecnico');

    expect(screenerHref(withoutFilters(query))).toBe('/screener?orden=rsi&vista=tecnico');
  });

  it('filtersKey no cambia con el orden ni la vista, y sí con los filtros', () => {
    const base = filtersKey(queryOf('pe_max=20'));

    expect(filtersKey(queryOf('pe_max=20&orden=rsi&vista=tecnico'))).toBe(base);
    expect(filtersKey(queryOf('pe_max=21'))).not.toBe(base);
    expect(serializeScreenerParams(queryOf(''))).toBe('');
  });
});
