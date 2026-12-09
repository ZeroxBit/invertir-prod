// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  createSavedScreen,
  deleteSavedScreen,
  getSavedScreens,
  updateSavedScreen,
} from '@/lib/api';
import { makeSaved } from './test-fixtures';
import { nameKey, sortSaved, useSavedScreens } from './use-saved-screens';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getSavedScreens: vi.fn(),
  createSavedScreen: vi.fn(),
  updateSavedScreen: vi.fn(),
  deleteSavedScreen: vi.fn(),
}));

const getMock = vi.mocked(getSavedScreens);
const createMock = vi.mocked(createSavedScreen);
const updateMock = vi.mocked(updateSavedScreen);
const deleteMock = vi.mocked(deleteSavedScreen);

beforeEach(() => {
  for (const mock of [getMock, createMock, updateMock, deleteMock]) mock.mockReset();
});

afterEach(cleanup);

const names = (items: { name: string }[] | null) => items?.map((item) => item.name);

describe('útiles', () => {
  it('ordena por nombre sin distinguir mayúsculas ni acentos', () => {
    const sorted = sortSaved([makeSaved(1, 'zeta'), makeSaved(2, 'Árbol'), makeSaved(3, 'beta')]);

    expect(names(sorted)).toEqual(['Árbol', 'beta', 'zeta']);
  });

  it('compara nombres sin espacios sobrantes ni mayúsculas', () => {
    expect(nameKey('  Grandes  ')).toBe(nameKey('grandes'));
  });
});

describe('useSavedScreens', () => {
  it('parte de la lista del servidor, ordenada', () => {
    const { result } = renderHook(() =>
      useSavedScreens([makeSaved(2, 'Beta'), makeSaved(1, 'Alfa')]),
    );

    expect(names(result.current.items)).toEqual(['Alfa', 'Beta']);
    expect(result.current.failed).toBe(false);
  });

  it('si el servidor no pudo, empieza fallida y «reload» la pide al navegador', async () => {
    getMock.mockResolvedValue([makeSaved(1, 'Alfa')]);
    const { result } = renderHook(() => useSavedScreens(null));
    expect(result.current.items).toBeNull();
    expect(result.current.failed).toBe(true);

    act(() => result.current.reload());
    await waitFor(() => expect(names(result.current.items)).toEqual(['Alfa']));
    expect(result.current.failed).toBe(false);
    expect(result.current.loading).toBe(false);
  });

  it('si «reload» falla sigue fallida y deja de cargar', async () => {
    getMock.mockRejectedValue(new ApiError(500));
    const { result } = renderHook(() => useSavedScreens(null));

    act(() => result.current.reload());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.failed).toBe(true);
    expect(result.current.items).toBeNull();
  });

  it('si el servidor entrega otra lista en una navegación posterior, la adopta', () => {
    const { result, rerender } = renderHook(({ initial }) => useSavedScreens(initial), {
      initialProps: { initial: null as ReturnType<typeof makeSaved>[] | null },
    });
    expect(result.current.failed).toBe(true);

    rerender({ initial: [makeSaved(1, 'Alfa')] });

    expect(names(result.current.items)).toEqual(['Alfa']);
    expect(result.current.failed).toBe(false);
  });

  it('create guarda, añade a la lista y la mantiene ordenada', async () => {
    createMock.mockResolvedValue(makeSaved(5, 'Beta', 'pe_max=20'));
    const { result } = renderHook(() =>
      useSavedScreens([makeSaved(1, 'Alfa'), makeSaved(2, 'Zeta')]),
    );

    await act(async () => {
      await result.current.create('Beta', 'pe_max=20');
    });

    expect(createMock).toHaveBeenCalledWith({ name: 'Beta', params: 'pe_max=20' });
    expect(names(result.current.items)).toEqual(['Alfa', 'Beta', 'Zeta']);
  });

  it('create lanza el error de la API y deja la lista como estaba', async () => {
    createMock.mockRejectedValue(new ApiError(409));
    const { result } = renderHook(() => useSavedScreens([makeSaved(1, 'Alfa')]));

    await act(async () => {
      await expect(result.current.create('Alfa', '')).rejects.toBeInstanceOf(ApiError);
    });

    expect(names(result.current.items)).toEqual(['Alfa']);
  });

  it('rename cambia el nombre en la lista y vuelve a ordenarla', async () => {
    updateMock.mockResolvedValue(makeSaved(1, 'Zzz'));
    const { result } = renderHook(() =>
      useSavedScreens([makeSaved(1, 'Alfa'), makeSaved(2, 'Beta')]),
    );

    await act(async () => {
      await result.current.rename(1, 'Zzz');
    });

    expect(updateMock).toHaveBeenCalledWith(1, { name: 'Zzz' });
    expect(names(result.current.items)).toEqual(['Beta', 'Zzz']);
  });

  it('remove borra de la lista cuando la API responde', async () => {
    deleteMock.mockResolvedValue(undefined);
    const { result } = renderHook(() =>
      useSavedScreens([makeSaved(1, 'Alfa'), makeSaved(2, 'Beta')]),
    );

    await act(async () => {
      await result.current.remove(1);
    });

    expect(deleteMock).toHaveBeenCalledWith(1);
    expect(names(result.current.items)).toEqual(['Beta']);
  });

  it('si remove falla, el filtro sigue en la lista', async () => {
    deleteMock.mockRejectedValue(new ApiError(500));
    const { result } = renderHook(() => useSavedScreens([makeSaved(1, 'Alfa')]));

    await act(async () => {
      await expect(result.current.remove(1)).rejects.toBeInstanceOf(ApiError);
    });

    expect(names(result.current.items)).toEqual(['Alfa']);
  });

  it('rechaza una respuesta de la API que no es un filtro', async () => {
    createMock.mockResolvedValue({ hola: 'mundo' } as never);
    const { result } = renderHook(() => useSavedScreens([]));

    await act(async () => {
      await expect(result.current.create('X', '')).rejects.toThrow();
    });

    expect(result.current.items).toEqual([]);
  });
});
