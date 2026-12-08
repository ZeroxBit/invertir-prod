import { describe, expect, it } from 'vitest';
import { financeHref, parseFinanceParams, parsePeriod, ratiosHref } from './params';

describe('parseFinanceParams', () => {
  it('sin parámetros: resultados y anual, sin aviso', () => {
    expect(parseFinanceParams({})).toEqual({
      statement: 'income',
      period: 'annual',
      invalid: false,
    });
  });

  it.each([
    ['resultados', 'income'],
    ['balance', 'balance'],
    ['flujo', 'cashflow'],
  ] as const)('estado=%s es %s', (estado, statement) => {
    expect(parseFinanceParams({ estado })).toEqual({ statement, period: 'annual', invalid: false });
  });

  it.each([
    ['anual', 'annual'],
    ['trimestral', 'quarter'],
  ] as const)('periodo=%s es %s', (periodo, period) => {
    expect(parseFinanceParams({ periodo })).toEqual({
      statement: 'income',
      period,
      invalid: false,
    });
  });

  it('combina estado y periodo', () => {
    expect(parseFinanceParams({ estado: 'flujo', periodo: 'trimestral' })).toEqual({
      statement: 'cashflow',
      period: 'quarter',
      invalid: false,
    });
  });

  it.each([
    [{ estado: 'balanza' }],
    [{ estado: 'income' }],
    [{ estado: 'BALANCE' }],
    [{ estado: '' }],
    [{ estado: ['balance', 'flujo'] }],
    [{ periodo: 'mensual' }],
    [{ periodo: 'quarter' }],
    [{ periodo: '__proto__' }],
    [{ estado: 'toString' }],
  ])('rechaza %j: usa los valores por defecto y avisa', (raw) => {
    expect(parseFinanceParams(raw)).toMatchObject({
      statement: 'income',
      period: 'annual',
      invalid: true,
    });
  });

  it('un valor inválido no estropea el otro', () => {
    expect(parseFinanceParams({ estado: 'balance', periodo: 'x' })).toEqual({
      statement: 'balance',
      period: 'annual',
      invalid: true,
    });
  });
});

describe('parsePeriod', () => {
  it('lee anual y trimestral; sin valor, anual', () => {
    expect(parsePeriod(undefined)).toEqual({ period: 'annual', invalid: false });
    expect(parsePeriod('trimestral')).toEqual({ period: 'quarter', invalid: false });
    expect(parsePeriod('x')).toEqual({ period: 'annual', invalid: true });
  });
});

describe('financeHref y ratiosHref', () => {
  it('los valores por defecto no se escriben', () => {
    expect(financeHref('AAPL', { statement: 'income', period: 'annual' })).toBe(
      '/instrumento/AAPL/finanzas',
    );
    expect(ratiosHref('AAPL', 'annual')).toBe('/instrumento/AAPL/ratios');
  });

  it('escribe el estado y el periodo que no son los de por defecto', () => {
    expect(financeHref('AAPL', { statement: 'balance', period: 'annual' })).toBe(
      '/instrumento/AAPL/finanzas?estado=balance',
    );
    expect(financeHref('AAPL', { statement: 'income', period: 'quarter' })).toBe(
      '/instrumento/AAPL/finanzas?periodo=trimestral',
    );
    expect(financeHref('BRK.B', { statement: 'cashflow', period: 'quarter' })).toBe(
      '/instrumento/BRK.B/finanzas?estado=flujo&periodo=trimestral',
    );
    expect(ratiosHref('AAPL', 'quarter')).toBe('/instrumento/AAPL/ratios?periodo=trimestral');
  });

  it('los enlaces vuelven a leerse igual (ida y vuelta)', () => {
    for (const statement of ['income', 'balance', 'cashflow'] as const) {
      for (const period of ['annual', 'quarter'] as const) {
        const href = financeHref('AAPL', { statement, period });
        const query = new URLSearchParams(href.split('?')[1] ?? '');
        expect(
          parseFinanceParams({
            estado: query.get('estado') ?? undefined,
            periodo: query.get('periodo') ?? undefined,
          }),
        ).toEqual({ statement, period, invalid: false });
      }
    }
  });
});
