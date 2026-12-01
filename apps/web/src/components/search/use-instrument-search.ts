'use client';

import type { InstrumentSummary } from '@invertir/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError, searchInstruments } from '@/lib/api';

/** Espera tras la última tecla antes de pedir resultados. */
export const SEARCH_DEBOUNCE_MS = 200;
/** Una petición que tarda más que esto se considera lenta y se muestra "Buscando…". */
export const SEARCH_SLOW_MS = 300;
/** Resultados que se piden a la API. */
export const SEARCH_LIMIT = 8;
/** Longitud máxima de la consulta que admite la API. */
export const SEARCH_MAX_LENGTH = 50;

export interface SearchState {
  /** Consulta (recortada) a la que corresponden `status` y `results`. */
  query: string;
  /** `idle`: aún sin respuesta; `success`: respuesta recibida; `error`: la última petición falló. */
  status: 'idle' | 'success' | 'error';
  results: InstrumentSummary[];
  /** La petición en curso lleva más de {@link SEARCH_SLOW_MS}. */
  slow: boolean;
}

const IDLE: SearchState = { query: '', status: 'idle', results: [], slow: false };

/**
 * Búsqueda de instrumentos con debounce y cancelación: solo la última consulta llega a la
 * pantalla (las anteriores se abortan con `AbortController` y, aunque su promesa se resolviera
 * tarde, se descartan).
 *
 * `onSettled` se llama al terminar la petición vigente: con los resultados, o con `null` si falló.
 */
export function useInstrumentSearch(
  onSettled?: (query: string, results: InstrumentSummary[] | null) => void,
) {
  const [state, setState] = useState<SearchState>(IDLE);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controller = useRef<AbortController | null>(null);
  /** Consulta esperando a que pase el debounce. */
  const queued = useRef<string | null>(null);
  /** Consulta con una petición en vuelo. */
  const inFlight = useRef<string | null>(null);
  const onSettledRef = useRef(onSettled);

  useEffect(() => {
    onSettledRef.current = onSettled;
  });

  /** Para temporizadores y aborta la petición en vuelo. No toca el estado. */
  const abortAll = useCallback(() => {
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    if (slowTimer.current) clearTimeout(slowTimer.current);
    debounceTimer.current = null;
    slowTimer.current = null;
    controller.current?.abort();
    controller.current = null;
    queued.current = null;
    inFlight.current = null;
  }, []);

  const cancel = useCallback(() => {
    abortAll();
    setState((current) => (current.slow ? { ...current, slow: false } : current));
  }, [abortAll]);

  const run = useCallback(
    async (query: string) => {
      abortAll();
      const request = new AbortController();
      controller.current = request;
      inFlight.current = query;
      slowTimer.current = setTimeout(() => {
        setState((current) => (current.slow ? current : { ...current, slow: true }));
      }, SEARCH_SLOW_MS);

      /** Cierra la petición vigente. Devuelve `false` si ya la habían reemplazado o cancelado. */
      const settle = (next: SearchState): boolean => {
        if (request.signal.aborted || controller.current !== request) return false;
        if (slowTimer.current) clearTimeout(slowTimer.current);
        slowTimer.current = null;
        controller.current = null;
        inFlight.current = null;
        setState(next);
        return true;
      };

      try {
        const response = await searchInstruments(query, {
          limit: SEARCH_LIMIT,
          signal: request.signal,
        });
        const { results } = response;
        if (settle({ query, status: 'success', results, slow: false })) {
          onSettledRef.current?.(query, results);
        }
      } catch (error) {
        if (isAbortError(error)) return;
        if (settle({ query, status: 'error', results: [], slow: false })) {
          onSettledRef.current?.(query, null);
        }
      }
    },
    [abortAll],
  );

  /** Pide resultados para `query` cuando pasen {@link SEARCH_DEBOUNCE_MS} sin teclear. */
  const schedule = useCallback(
    (query: string) => {
      cancel();
      queued.current = query;
      debounceTimer.current = setTimeout(() => {
        void run(query);
      }, SEARCH_DEBOUNCE_MS);
    },
    [cancel, run],
  );

  /** Pide resultados ya, sin esperar al debounce, salvo que ya haya una petición para `query`. */
  const searchNow = useCallback(
    (query: string) => {
      if (inFlight.current === query) return;
      void run(query);
    },
    [run],
  );

  /** Cancela todo y vuelve al estado inicial (campo vacío). */
  const reset = useCallback(() => {
    abortAll();
    setState(IDLE);
  }, [abortAll]);

  // Al desmontar no debe quedar nada en vuelo.
  useEffect(() => abortAll, [abortAll]);

  return { state, schedule, searchNow, cancel, reset };
}
