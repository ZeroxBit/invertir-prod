'use client';

import type { InstrumentNewsScope, NewsItem, NewsLoadState } from '@invertir/shared';
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { appendPage, mergeFirstPage } from './merge';
import { isNewsPage, type FetchNewsPage, type NewsPage } from './types';

/** Cada cuánto se vuelve a pedir la primera página mientras hay una descarga en marcha. */
export const POLL_INTERVAL_MS = 2_000;

/** Cuánto dura como máximo ese sondeo: pasado este tiempo se avisa de que tarda más de lo normal. */
export const POLL_MAX_MS = 45_000;

/** Cada cuánto se refresca la primera página, y cuánto sin refrescar hace falta para hacerlo al volver a la pestaña. */
export const REFRESH_INTERVAL_MS = 5 * 60_000;

export interface UseNewsFeedOptions {
  /**
   * Identifica la lista (la categoría o el valor). Al cambiar, se descarta todo lo cargado, se
   * cancela lo pendiente y empieza de nuevo con `initial`: una respuesta tardía de la lista
   * anterior nunca se mezcla con la nueva.
   */
  feedKey: string;
  /** La primera página, ya cargada en el servidor; `null` si no se pudo pedir. */
  initial: NewsPage | null;
  /** Cómo se pide una página. No hace falta que sea estable. */
  fetchPage: FetchNewsPage;
}

interface FeedState {
  feedKey: string;
  items: NewsItem[];
  nextCursor: string | null;
  scope: InstrumentNewsScope | null;
  /** Estado de la descarga que dio la última primera página, o `null` si no ha llegado ninguna. */
  loadState: NewsLoadState | null;
  /** La última petición de la primera página falló (o no hubo primera página en el servidor). */
  failed: boolean;
  /** Peticiones de la primera página terminadas: reinicia la cuenta atrás del refresco. */
  attempts: number;
  loadingFirst: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  /** El sondeo llegó a su límite sin que la descarga terminara. */
  slow: boolean;
}

type FeedAction =
  | { type: 'reset'; state: FeedState }
  | { type: 'first-start'; feedKey: string }
  | { type: 'first-ok'; feedKey: string; page: NewsPage }
  | { type: 'first-fail'; feedKey: string }
  | { type: 'slow'; feedKey: string }
  | { type: 'retry'; feedKey: string }
  | { type: 'more-start'; feedKey: string }
  | { type: 'more-ok'; feedKey: string; fromCursor: string; page: NewsPage }
  | { type: 'more-fail'; feedKey: string };

/**
 * ¿Hay una descarga en marcha de la que merezca la pena esperar el resultado? Sí si la API lo dice
 * (`refreshing`, o el estado `loading`) y también si no hay noticias y la descarga aún no se ha
 * pedido (`pending`): sin nada que enseñar, es lo único que cabe esperar.
 */
export function isBusy(loadState: NewsLoadState | null, hasItems: boolean): boolean {
  if (loadState === null) return false;
  return (
    loadState.refreshing ||
    loadState.status === 'loading' ||
    (!hasItems && loadState.status === 'pending')
  );
}

function createState(feedKey: string, initial: NewsPage | null): FeedState {
  const base: FeedState = {
    feedKey,
    items: [],
    nextCursor: null,
    scope: null,
    loadState: null,
    failed: initial === null,
    attempts: 0,
    loadingFirst: false,
    loadingMore: false,
    moreFailed: false,
    slow: false,
  };
  if (initial === null) return base;
  const merged = mergeFirstPage({ items: [], nextCursor: null }, initial);
  return { ...base, ...merged, scope: initial.scope ?? null, loadState: initial.state };
}

function reducer(state: FeedState, action: FeedAction): FeedState {
  if (action.type === 'reset') return action.state;
  // Una respuesta de otra lista (la anterior) no toca nada.
  if (action.feedKey !== state.feedKey) return state;

  switch (action.type) {
    case 'first-start':
      return { ...state, loadingFirst: true };
    case 'first-ok': {
      const merged = mergeFirstPage(state, action.page);
      const next: FeedState = {
        ...state,
        ...merged,
        scope: action.page.scope ?? state.scope,
        loadState: action.page.state,
        failed: false,
        attempts: state.attempts + 1,
        loadingFirst: false,
      };
      // Si la descarga terminó, el aviso de "tarda más de lo normal" ya no tiene sentido.
      return isBusy(next.loadState, next.items.length > 0) ? next : { ...next, slow: false };
    }
    case 'first-fail':
      return { ...state, failed: true, attempts: state.attempts + 1, loadingFirst: false };
    case 'slow':
      return { ...state, slow: true };
    case 'retry':
      return { ...state, slow: false };
    case 'more-start':
      return { ...state, loadingMore: true, moreFailed: false };
    case 'more-ok':
      // Si mientras tanto la lista cambió de cursor (un hueco la sustituyó), esta página ya no encaja.
      if (state.nextCursor !== action.fromCursor) return { ...state, loadingMore: false };
      return { ...state, ...appendPage(state, action.page), loadingMore: false };
    case 'more-fail':
      return { ...state, loadingMore: false, moreFailed: true };
  }
}

/** Lo que devuelve {@link useNewsFeed}. */
export interface NewsFeed {
  /** Las noticias cargadas, de la más reciente a la más antigua. */
  items: NewsItem[];
  /** ¿Hay más páginas que pedir con {@link NewsFeed.loadMore}? */
  hasMore: boolean;
  /** Qué noticias son (solo en las de un instrumento), cuando se sabe. */
  scope: InstrumentNewsScope | null;
  /** Estado de la descarga, o `null` si la API no ha respondido nunca. */
  loadState: NewsLoadState | null;
  /** La última petición de la primera página falló. */
  failed: boolean;
  /** Hay una descarga en marcha (se sondea). */
  busy: boolean;
  /** El sondeo se agotó sin que la descarga terminara. */
  slow: boolean;
  /** Se está pidiendo la primera página (reintento, sondeo o refresco). */
  loadingFirst: boolean;
  loadingMore: boolean;
  /** La última petición de "Cargar más" falló (lo cargado sigue ahí). */
  moreFailed: boolean;
  /** Pide la página siguiente. Ignora los clics mientras hay una petición en curso. */
  loadMore: () => void;
  /** Vuelve a pedir la primera página y reanuda el sondeo si procede. */
  retry: () => void;
}

/**
 * Todo el comportamiento de una lista de noticias en el navegador. Parte de la primera página ya
 * cargada en el servidor y:
 *
 * - Pagina con cursor ("Cargar más"): sin repetidas (por `id`), con un error recuperable que no
 *   borra lo cargado y sin peticiones dobles por un doble clic.
 * - Mientras hay una descarga en marcha (`state.refreshing`) vuelve a pedir la primera página cada
 *   {@link POLL_INTERVAL_MS}, en pausa con la pestaña oculta, y se detiene a los
 *   {@link POLL_MAX_MS} (`slow`).
 * - Refresca la primera página cada {@link REFRESH_INTERVAL_MS} y al volver a una pestaña que lleva
 *   más de eso sin refrescarse.
 * - Funde cada primera página nueva con lo cargado (ver `mergeFirstPage`).
 * - Cancela lo pendiente al desmontar o al cambiar `feedKey`.
 *
 * No usa `router.refresh()`: no vuelve a pedir la página entera al servidor.
 */
export function useNewsFeed({ feedKey, initial, fetchPage }: UseNewsFeedOptions): NewsFeed {
  const [stored, dispatch] = useReducer(reducer, undefined, () => createState(feedKey, initial));

  // Al cambiar de lista se empieza de cero en el mismo render (sin pintar nunca noticias ajenas).
  let state = stored;
  if (stored.feedKey !== feedKey) {
    state = createState(feedKey, initial);
    dispatch({ type: 'reset', state });
  }

  const fetchRef = useRef(fetchPage);
  useEffect(() => {
    fetchRef.current = fetchPage;
  });

  const controllerRef = useRef<AbortController | null>(null);
  const firstInFlight = useRef(false);
  const moreInFlight = useRef(false);
  const lastAttemptAt = useRef(0);

  // Una señal por lista: al cambiarla o desmontar, todo lo pendiente se cancela.
  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    firstInFlight.current = false;
    moreInFlight.current = false;
    lastAttemptAt.current = Date.now();
    return () => controller.abort();
  }, [feedKey]);

  const fetchFirst = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller || controller.signal.aborted || firstInFlight.current) return;
    firstInFlight.current = true;
    dispatch({ type: 'first-start', feedKey });
    try {
      const page = await fetchRef.current(undefined, controller.signal);
      if (controller.signal.aborted) return;
      if (!isNewsPage(page)) throw new Error('Respuesta de noticias no válida');
      dispatch({ type: 'first-ok', feedKey, page });
    } catch {
      if (!controller.signal.aborted) dispatch({ type: 'first-fail', feedKey });
    } finally {
      if (controllerRef.current === controller) {
        firstInFlight.current = false;
        lastAttemptAt.current = Date.now();
      }
    }
  }, [feedKey]);

  const { nextCursor } = state;
  const loadMore = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller || controller.signal.aborted || nextCursor === null || moreInFlight.current) {
      return;
    }
    moreInFlight.current = true;
    dispatch({ type: 'more-start', feedKey });
    try {
      const page = await fetchRef.current(nextCursor, controller.signal);
      if (controller.signal.aborted) return;
      if (!isNewsPage(page)) throw new Error('Respuesta de noticias no válida');
      dispatch({ type: 'more-ok', feedKey, fromCursor: nextCursor, page });
    } catch {
      if (!controller.signal.aborted) dispatch({ type: 'more-fail', feedKey });
    } finally {
      if (controllerRef.current === controller) moreInFlight.current = false;
    }
  }, [feedKey, nextCursor]);

  const retry = useCallback(() => {
    dispatch({ type: 'retry', feedKey });
    void fetchFirst();
  }, [feedKey, fetchFirst]);

  const busy = isBusy(state.loadState, state.items.length > 0);
  const { slow } = state;

  // Sondeo: mientras haya una descarga en marcha, la primera página cada 2 s, en pausa con la
  // pestaña oculta y hasta un máximo de 45 s.
  useEffect(() => {
    if (!busy || slow) return;
    let cancelled = false;
    let running = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (cancelled || running) return;
      running = true;
      clearTimeout(timer);
      try {
        if (document.visibilityState === 'visible') await fetchFirst();
      } finally {
        running = false;
      }
      if (!cancelled) timer = setTimeout(tick, POLL_INTERVAL_MS);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !running) void tick();
    };

    timer = setTimeout(tick, POLL_INTERVAL_MS);
    const stop = setTimeout(() => {
      cancelled = true;
      clearTimeout(timer);
      dispatch({ type: 'slow', feedKey });
    }, POLL_MAX_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(stop);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [busy, slow, feedKey, fetchFirst]);

  // Refresco periódico: 5 minutos después de la última petición, si la pestaña se ve.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (document.visibilityState === 'visible') void fetchFirst();
    }, REFRESH_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [fetchFirst, state.attempts]);

  // Al volver a la pestaña tras más de 5 minutos sin refrescar (el temporizador no actúa con la
  // pestaña oculta).
  useEffect(() => {
    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastAttemptAt.current >= REFRESH_INTERVAL_MS
      ) {
        void fetchFirst();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [fetchFirst]);

  return {
    items: state.items,
    hasMore: state.nextCursor !== null,
    scope: state.scope,
    loadState: state.loadState,
    failed: state.failed,
    busy,
    slow,
    loadingFirst: state.loadingFirst,
    loadingMore: state.loadingMore,
    moreFailed: state.moreFailed,
    loadMore: () => void loadMore(),
    retry,
  };
}
