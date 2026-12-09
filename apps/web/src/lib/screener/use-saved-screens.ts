'use client';

import type { SavedScreen } from '@invertir/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createSavedScreen,
  deleteSavedScreen,
  getSavedScreens,
  updateSavedScreen,
} from '@/lib/api';
import { isSavedScreen, isSavedScreenList } from './types';

/** Los filtros guardados por nombre, sin distinguir mayúsculas ni acentos de teclado. */
export function sortSaved(items: readonly SavedScreen[]): SavedScreen[] {
  return [...items].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
}

/** Un nombre sin espacios sobrantes y en minúsculas, para comparar si dos nombres son el mismo. */
export function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** Lo que devuelve {@link useSavedScreens}. */
export interface SavedScreens {
  /** Los filtros guardados, por nombre; `null` si todavía no se pudieron cargar. */
  items: SavedScreen[] | null;
  /** Se está pidiendo la lista. */
  loading: boolean;
  /** La última petición de la lista falló. */
  failed: boolean;
  /** Vuelve a pedir la lista. */
  reload: () => void;
  /** Guarda un filtro nuevo. Lanza el error de la API (409 si el nombre se repite). */
  create: (name: string, params: string) => Promise<SavedScreen>;
  /** Cambia el nombre de un filtro. Lanza el error de la API. */
  rename: (id: number, name: string) => Promise<SavedScreen>;
  /** Borra un filtro. Lanza el error de la API. */
  remove: (id: number) => Promise<void>;
}

/**
 * Los filtros guardados en el navegador. Parte de lo que cargó el servidor (`null` si no pudo) y, si
 * el servidor entrega otra lista (cada navegación vuelve a pedirla), se queda con la nueva. Las
 * operaciones actualizan la lista al terminar bien; si fallan la dejan como estaba y lanzan el error
 * para que el diálogo lo cuente.
 */
export function useSavedScreens(initial: SavedScreen[] | null): SavedScreens {
  const [items, setItems] = useState<SavedScreen[] | null>(initial ? sortSaved(initial) : null);
  const [failed, setFailed] = useState(initial === null);
  const [loading, setLoading] = useState(false);

  // Si el servidor entrega otra lista, es la más reciente: se adopta en el mismo render. Se compara
  // el contenido, no la referencia, para no repetirlo con una lista nueva pero igual.
  const initialKey = initial === null ? null : JSON.stringify(initial);
  const [seen, setSeen] = useState(initialKey);
  if (seen !== initialKey) {
    setSeen(initialKey);
    if (initial) {
      setItems(sortSaved(initial));
      setFailed(false);
    }
  }

  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const reload = useCallback(() => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setLoading(true);
    getSavedScreens({ signal: current.signal, cache: 'no-store' })
      .then((list) => {
        if (current.signal.aborted) return;
        if (!isSavedScreenList(list)) throw new Error('Respuesta de filtros guardados no válida');
        setItems(sortSaved(list));
        setFailed(false);
      })
      .catch(() => {
        if (!current.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!current.signal.aborted) setLoading(false);
      });
  }, []);

  const create = useCallback(async (name: string, params: string) => {
    const saved = await createSavedScreen({ name, params });
    if (!isSavedScreen(saved)) throw new Error('Respuesta de filtro guardado no válida');
    setItems((list) => sortSaved([...(list ?? []), saved]));
    return saved;
  }, []);

  const rename = useCallback(async (id: number, name: string) => {
    const saved = await updateSavedScreen(id, { name });
    if (!isSavedScreen(saved)) throw new Error('Respuesta de filtro guardado no válida');
    setItems((list) => sortSaved((list ?? []).map((item) => (item.id === id ? saved : item))));
    return saved;
  }, []);

  const remove = useCallback(async (id: number) => {
    await deleteSavedScreen(id);
    setItems((list) => (list ?? []).filter((item) => item.id !== id));
  }, []);

  return { items, loading, failed, reload, create, rename, remove };
}
