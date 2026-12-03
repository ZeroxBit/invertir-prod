import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getFavorites } from '@/lib/api';
import { loadFavorites } from './server';
import { makeFavoritesResponse } from './test-utils';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getFavorites: vi.fn(),
}));

const getFavoritesMock = vi.mocked(getFavorites);

beforeEach(() => {
  getFavoritesMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('loadFavorites', () => {
  it('devuelve los favoritos, pedidos sin caché y con un tiempo límite corto', async () => {
    const response = makeFavoritesResponse(['AAPL']);
    getFavoritesMock.mockResolvedValue(response);

    await expect(loadFavorites()).resolves.toBe(response);

    expect(getFavoritesMock).toHaveBeenCalledWith({ cache: 'no-store', timeoutMs: 3000 });
  });

  it.each([
    ['la API responde con un error', new ApiError(500)],
    ['la API no responde', new ApiError(0, null, { kind: 'network' })],
    ['se agota el tiempo', new ApiError(0, null, { kind: 'timeout' })],
    ['la API aún no tiene favoritos (404)', new ApiError(404)],
  ])('si %s devuelve null en vez de lanzar', async (_name, error) => {
    getFavoritesMock.mockRejectedValue(error);

    await expect(loadFavorites()).resolves.toBeNull();
  });

  it('una respuesta con otra forma se trata como un fallo', async () => {
    getFavoritesMock.mockResolvedValue({ sections: [] } as never);

    await expect(loadFavorites()).resolves.toBeNull();
  });

  it('un error que no es de la API (fallo de programación) sí se propaga', async () => {
    getFavoritesMock.mockRejectedValue(new RangeError('bug'));

    await expect(loadFavorites()).rejects.toThrow('bug');
  });
});
