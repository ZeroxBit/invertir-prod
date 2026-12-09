import { defaultScreenerQuery, parseScreenerParams } from '@invertir/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getSavedScreens, getScreener } from '@/lib/api';
import { loadSavedScreens, loadScreener } from './load';
import { makeRow, makeSaved, makeScreenerResponse } from './test-fixtures';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getScreener: vi.fn(),
  getSavedScreens: vi.fn(),
}));

const getScreenerMock = vi.mocked(getScreener);
const getSavedMock = vi.mocked(getSavedScreens);

beforeEach(() => {
  getScreenerMock.mockReset();
  getSavedMock.mockReset();
});

describe('loadScreener', () => {
  it('pide la consulta sin caché y devuelve la respuesta', async () => {
    const response = makeScreenerResponse([makeRow('AAPL')]);
    getScreenerMock.mockResolvedValue(response);
    const query = parseScreenerParams(new URLSearchParams('pe_max=20')).query;

    await expect(loadScreener(query)).resolves.toBe(response);
    expect(getScreenerMock).toHaveBeenCalledWith(
      query,
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it.each([
    ['la API falla', () => getScreenerMock.mockRejectedValue(new ApiError(500))],
    [
      'no hay red',
      () => getScreenerMock.mockRejectedValue(new ApiError(0, null, { kind: 'network' })),
    ],
    ['responde otra cosa', () => getScreenerMock.mockResolvedValue({ hola: 'mundo' } as never)],
    [
      'responde una lista de filas con otra forma',
      () =>
        getScreenerMock.mockResolvedValue({ ...makeScreenerResponse([]), rows: [1, 2] } as never),
    ],
  ])('devuelve null, sin lanzar, si %s', async (_name, arrange) => {
    arrange();

    await expect(loadScreener(defaultScreenerQuery())).resolves.toBeNull();
  });
});

describe('loadSavedScreens', () => {
  it('devuelve la lista', async () => {
    const saved = [makeSaved(1, 'Mis grandes', 'cap_min=200000')];
    getSavedMock.mockResolvedValue(saved);

    await expect(loadSavedScreens()).resolves.toBe(saved);
    expect(getSavedMock).toHaveBeenCalledWith(expect.objectContaining({ cache: 'no-store' }));
  });

  it('devuelve null, sin lanzar, si falla o la respuesta no es una lista de filtros', async () => {
    getSavedMock.mockRejectedValue(new ApiError(500));
    await expect(loadSavedScreens()).resolves.toBeNull();

    getSavedMock.mockResolvedValue([{ nombre: 'x' }] as never);
    await expect(loadSavedScreens()).resolves.toBeNull();
  });
});
