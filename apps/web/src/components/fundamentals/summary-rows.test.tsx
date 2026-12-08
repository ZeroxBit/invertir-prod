// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getFinancials, getFundamentals } from '@/lib/api';
import { FundamentalSummaryRows } from './summary-rows';
import {
  makeEmptyOverview,
  makeFinancials,
  makeOverview,
  makeProfile,
  makeQuarterRows,
  makeRatios,
} from './test-fixtures';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getFundamentals: vi.fn(),
  getFinancials: vi.fn(),
}));

const getFundamentalsMock = vi.mocked(getFundamentals);
const getFinancialsMock = vi.mocked(getFinancials);
const NBSP = ' ';

/** El componente es asíncrono (de servidor): se espera su resultado y se pinta. */
async function renderRows(type: 'stock' | 'etf' = 'stock') {
  const element = await FundamentalSummaryRows({ symbol: 'AMD', type });
  return render(<dl>{element as ReactElement}</dl>);
}
const rows = () =>
  [...document.querySelectorAll('dl > div')].map((row) => [
    row.querySelector('dt')?.textContent,
    row.querySelector('dd')?.textContent,
  ]);

beforeEach(() => {
  getFundamentalsMock.mockReset();
  getFinancialsMock.mockReset();
  getFundamentalsMock.mockResolvedValue(
    makeOverview('ready', { ratios: makeRatios({ dividendYield: 0.0219 }) }),
  );
  getFinancialsMock.mockResolvedValue(makeFinancials(makeQuarterRows(), 'quarter'));
});

afterEach(cleanup);

describe('FundamentalSummaryRows', () => {
  it('añade capitalización, P/E, BPA de 12 meses y rentabilidad por dividendo', async () => {
    await renderRows();

    expect(rows()).toEqual([
      ['Capitalización', `739.9${NBSP}mil${NBSP}M USD`],
      ['P/E', '46.7×'],
      ['BPA (12 meses)', '2.52'],
      ['Rentabilidad por dividendo', '2.19%'],
    ]);
  });

  it('pide el estado de los fundamentales (que dispara la carga) y los 4 últimos trimestres, sin caché', async () => {
    await renderRows();

    expect(getFundamentalsMock).toHaveBeenCalledWith('AMD', { cache: 'no-store' });
    expect(getFinancialsMock).toHaveBeenCalledWith(
      'AMD',
      { period: 'quarter', limit: 4 },
      { cache: 'no-store' },
    );
  });

  it('solo salen las filas que existen: sin dividendo ni P/E (pérdidas) se omiten', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeOverview('ready', { ratios: makeRatios({ pe: null, dividendYield: null }) }),
    );
    await renderRows();

    expect(rows().map(([label]) => label)).toEqual(['Capitalización', 'BPA (12 meses)']);
  });

  it('el BPA de 12 meses no se estima si faltan trimestres', async () => {
    getFinancialsMock.mockResolvedValue(makeFinancials(makeQuarterRows().slice(0, 2), 'quarter'));
    await renderRows();

    expect(rows().map(([label]) => label)).not.toContain('BPA (12 meses)');
  });

  it('un BPA negativo se muestra con su signo', async () => {
    getFinancialsMock.mockResolvedValue(
      makeFinancials(
        makeQuarterRows().map((row) => ({ ...row, income: { ...row.income, epsDiluted: -0.25 } })),
        'quarter',
      ),
    );
    await renderRows();

    expect(rows().find(([label]) => label === 'BPA (12 meses)')?.[1]).toBe('-1.00');
  });

  it('sin datos todavía (la carga empieza) no pinta nada', async () => {
    getFundamentalsMock.mockResolvedValue(makeEmptyOverview('pending'));
    getFinancialsMock.mockResolvedValue(makeFinancials([], 'quarter'));
    await renderRows();

    expect(rows()).toEqual([]);
  });

  it('si la API falla no pinta nada ni rompe la página', async () => {
    getFundamentalsMock.mockRejectedValue(new ApiError(0, null, { kind: 'network' }));
    getFinancialsMock.mockRejectedValue(new ApiError(500));
    await renderRows();

    expect(rows()).toEqual([]);
  });

  it('si solo fallan los trimestres, siguen saliendo los demás datos', async () => {
    getFinancialsMock.mockRejectedValue(new ApiError(500));
    await renderRows();

    expect(rows().map(([label]) => label)).toEqual([
      'Capitalización',
      'P/E',
      'Rentabilidad por dividendo',
    ]);
  });

  it('un perfil sin capitalización omite esa fila', async () => {
    getFundamentalsMock.mockResolvedValue(
      makeOverview('ready', { profile: makeProfile({ marketCap: undefined }) }),
    );
    await renderRows();

    expect(rows().map(([label]) => label)).not.toContain('Capitalización');
  });

  it('un error que no es de la API (fallo de programación) se propaga', async () => {
    getFundamentalsMock.mockRejectedValue(new RangeError('bug'));

    await expect(FundamentalSummaryRows({ symbol: 'AMD', type: 'stock' })).rejects.toThrow('bug');
  });

  it.each(['etf', 'forex', 'crypto'] as const)(
    'en %s no pide nada y no pinta nada',
    async (type) => {
      const element = await FundamentalSummaryRows({ symbol: 'SPY', type });

      expect(element).toBeNull();
      expect(getFundamentalsMock).not.toHaveBeenCalled();
      expect(screen.queryAllByRole('term')).toHaveLength(0);
    },
  );
});
