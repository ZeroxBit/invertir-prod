import { PORTFOLIO_CURRENCIES, PORTFOLIO_RANGES, TRANSACTIONS_MAX_LIMIT } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { validateQuery } from '../../instruments/dto/validate-query.test-utils';
import { PortfolioHistoryQueryDto, PortfolioQueryDto } from './portfolio-query.dto';
import { TransactionsQueryDto } from './transactions-query.dto';

const valid = async (query: Record<string, unknown>) => {
  const result = await validateQuery(TransactionsQueryDto, query);
  if (!result.ok) throw new Error(result.messages.join(' | '));
  return result.value;
};
const invalid = async (query: Record<string, unknown>) => {
  const result = await validateQuery(TransactionsQueryDto, query);
  if (result.ok) throw new Error(`Se esperaba un error: ${JSON.stringify(result.value)}`);
  return result.messages;
};

describe('TransactionsQueryDto', () => {
  it('sin parámetros es válido', async () => {
    expect(await valid({})).toMatchObject({});
  });

  it('normaliza el símbolo y convierte limit en número', async () => {
    const value = await valid({
      symbol: ' aapl ',
      type: 'sell',
      from: '2026-01-01',
      to: '2026-03-31',
      limit: '25',
    });
    expect(value).toMatchObject({
      symbol: 'AAPL',
      type: 'sell',
      from: '2026-01-01',
      to: '2026-03-31',
      limit: 25,
    });
  });

  it.each(['A'.repeat(21), 'AA..PL', 'A$B', ''])('rechaza el símbolo "%s"', async (symbol) => {
    expect((await invalid({ symbol })).join(' ')).toContain('symbol');
  });

  it.each(['transfer', 'BUY', ''])('rechaza el tipo "%s"', async (type) => {
    expect(await invalid({ type })).toEqual(['type debe ser uno de: buy, sell, dividend, split']);
  });

  it.each(['2026-02-30', '2026-3-1', '01/02/2026', '1969-12-31', 'hoy', '2026-01-01T00:00:00Z'])(
    'rechaza la fecha "%s"',
    async (from) => {
      expect((await invalid({ from })).join(' ')).toContain('from debe ser una fecha real');
      expect((await invalid({ to: from })).join(' ')).toContain('to debe ser una fecha real');
    },
  );

  it('to no puede ser anterior a from, y puede ser igual', async () => {
    expect(await invalid({ from: '2026-03-02', to: '2026-03-01' })).toEqual([
      'to no puede ser anterior a from',
    ]);
    expect(await valid({ from: '2026-03-02', to: '2026-03-02' })).toMatchObject({
      from: '2026-03-02',
    });
  });

  it.each(['0', '-1', '1.5', 'abc', `${TRANSACTIONS_MAX_LIMIT + 1}`, '1e2', ''])(
    'rechaza limit "%s"',
    async (limit) => {
      expect(await invalid({ limit })).toEqual([
        `limit debe ser un número entero entre 1 y ${TRANSACTIONS_MAX_LIMIT}`,
      ]);
    },
  );

  it(`admite limit de 1 y de ${TRANSACTIONS_MAX_LIMIT}`, async () => {
    expect((await valid({ limit: '1' })).limit).toBe(1);
    expect((await valid({ limit: String(TRANSACTIONS_MAX_LIMIT) })).limit).toBe(
      TRANSACTIONS_MAX_LIMIT,
    );
  });

  it('el cursor es un texto de longitud acotada (su validez la comprueba el servicio)', async () => {
    expect((await valid({ cursor: 'abc' })).cursor).toBe('abc');
    expect(await invalid({ cursor: 'x'.repeat(201) })).toEqual(['cursor no es válido']);
  });

  it('rechaza parámetros desconocidos', async () => {
    expect((await invalid({ page: '2' })).join(' ')).toContain('page');
  });
});

describe('PortfolioQueryDto y PortfolioHistoryQueryDto', () => {
  it.each(PORTFOLIO_CURRENCIES)('admite currency=%s', async (currency) => {
    expect(await validateQuery(PortfolioQueryDto, { currency })).toMatchObject({ ok: true });
  });

  it.each(['EUR', 'usd', 'mxn', ''])('rechaza currency="%s"', async (currency) => {
    expect(await validateQuery(PortfolioQueryDto, { currency })).toEqual({
      ok: false,
      messages: ['currency debe ser uno de: USD, MXN'],
    });
  });

  it('sin parámetros es válido, y los desconocidos se rechazan', async () => {
    expect(await validateQuery(PortfolioQueryDto, {})).toMatchObject({ ok: true });
    expect(await validateQuery(PortfolioQueryDto, { range: '1Y' })).toMatchObject({ ok: false });
  });

  it.each(PORTFOLIO_RANGES)('el histórico admite range=%s', async (range) => {
    expect(await validateQuery(PortfolioHistoryQueryDto, { range, currency: 'MXN' })).toMatchObject(
      { ok: true },
    );
  });

  it.each(['2Y', '1y', 'max', '', '1D'])('el histórico rechaza range="%s"', async (range) => {
    expect(await validateQuery(PortfolioHistoryQueryDto, { range })).toEqual({
      ok: false,
      messages: [`range debe ser uno de: ${PORTFOLIO_RANGES.join(', ')}`],
    });
  });
});
