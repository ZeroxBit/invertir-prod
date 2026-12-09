'use client';

import type { EarningsCalendarResponse } from '@invertir/shared';
import { useCallback, useEffect, useReducer, useRef } from 'react';
import { isCalendarResponse, type FetchCalendarWeek } from './types';

/** Cada cuánto se vuelve a pedir la semana mientras se descarga el calendario por primera vez. */
export const POLL_INTERVAL_MS = 3_000;

/** Cuánto dura como máximo ese sondeo: pasado este tiempo se avisa de que tarda más de lo normal. */
export const POLL_MAX_MS = 45_000;

/** Cada cuánto se refresca la semana (el worker descarga el calendario cada hora). */
export const REFRESH_INTERVAL_MS = 15 * 60_000;

/** Lo que el servidor consiguió de una semana: su respuesta, o `null` si no pudo pedirla. */
export interface InitialCalendar {
  /** Lunes de la semana que el servidor pidió. */
  week: string;
  response: EarningsCalendarResponse | null;
}

export interface UseEarningsCalendarOptions {
  /** Lunes de la semana que se enseña. Al cambiar, se descarta todo y se empieza de nuevo. */
  week: string;
  /** Lo que el servidor cargó. Solo sirve si es de la misma semana; si no, se pide en cuanto se monta. */
  initial: InitialCalendar;
  /** Cómo se pide una semana. No hace falta que sea estable. */
  fetchWeek: FetchCalendarWeek;
}

interface CalendarState {
  week: string;
  response: EarningsCalendarResponse | null;
  /** La última petición falló (o no hubo respuesta en el servidor). */
  failed: boolean;
  /** Se está pidiendo la semana por primera vez, o se vuelve a pedir. */
  loading: boolean;
  /** Peticiones terminadas: reinicia la cuenta atrás del refresco. */
  attempts: number;
  /** El sondeo llegó a su límite sin que la descarga terminara. */
  slow: boolean;
}

type CalendarAction =
  | { type: 'reset'; state: CalendarState }
  | { type: 'start'; week: string }
  | { type: 'ok'; week: string; response: EarningsCalendarResponse }
  | { type: 'fail'; week: string }
  | { type: 'slow'; week: string }
  | { type: 'retry'; week: string };

/**
 * ¿Se está descargando el calendario por primera vez? Solo se espera cuando todavía no hay ningún día
 * descargado (`coverage` vacía): con datos de otras semanas, una semana vacía lo está de verdad y
 * la descarga horaria de fondo no cambia lo que se ve.
 */
export function isBusy(response: EarningsCalendarResponse | null): boolean {
  if (response === null || response.coverage.from !== null) return false;
  const { status, refreshing } = response.state;
  return refreshing || status === 'loading' || status === 'pending';
}

function createState(week: string, initial: InitialCalendar): CalendarState {
  const fromServer = initial.week === week;
  return {
    week,
    response: fromServer ? initial.response : null,
    failed: fromServer && initial.response === null,
    // Si el servidor pidió otra semana, esta se pide al montarse.
    loading: !fromServer,
    attempts: 0,
    slow: false,
  };
}

function reducer(state: CalendarState, action: CalendarAction): CalendarState {
  if (action.type === 'reset') return action.state;
  // Una respuesta de otra semana (la anterior) no toca nada.
  if (action.week !== state.week) return state;

  switch (action.type) {
    case 'start':
      return { ...state, loading: true };
    case 'ok': {
      const next: CalendarState = {
        ...state,
        response: action.response,
        failed: false,
        loading: false,
        attempts: state.attempts + 1,
      };
      // Si la descarga terminó, el aviso de "tarda más de lo normal" ya no tiene sentido.
      return isBusy(next.response) ? next : { ...next, slow: false };
    }
    case 'fail':
      return { ...state, failed: true, loading: false, attempts: state.attempts + 1 };
    case 'slow':
      return { ...state, slow: true };
    case 'retry':
      return { ...state, slow: false };
  }
}

/** Lo que devuelve {@link useEarningsCalendar}. */
export interface EarningsCalendar {
  /** La última respuesta correcta de esta semana, o `null` si no ha llegado ninguna. */
  response: EarningsCalendarResponse | null;
  /** La última petición falló (lo que ya se había cargado sigue ahí). */
  failed: boolean;
  /** Se está pidiendo la semana. */
  loading: boolean;
  /** El calendario se está descargando por primera vez (se sondea). */
  busy: boolean;
  /** El sondeo se agotó sin que la descarga terminara. */
  slow: boolean;
  /** Vuelve a pedir la semana y reanuda el sondeo si procede. */
  retry: () => void;
}

/**
 * Todo el comportamiento de una semana del calendario en el navegador. Parte de lo que cargó el
 * servidor y:
 *
 * - Si el servidor pidió otra semana (la "de hoy" se decide con el día local, que el servidor no
 *   conoce), pide la buena al montarse.
 * - Mientras el calendario se descarga por primera vez ({@link isBusy}) vuelve a pedirlo cada
 *   {@link POLL_INTERVAL_MS}, en pausa con la pestaña oculta, y se detiene a los {@link POLL_MAX_MS}
 *   (`slow`).
 * - Lo refresca cada {@link REFRESH_INTERVAL_MS} con la pestaña visible y al volver a una pestaña
 *   que lleva más de eso sin refrescarse.
 * - Cancela lo pendiente al desmontar o al cambiar de semana: una respuesta tardía de la semana
 *   anterior nunca se mezcla con la nueva.
 *
 * No usa `router.refresh()`: no vuelve a pedir la página entera al servidor.
 */
export function useEarningsCalendar({
  week,
  initial,
  fetchWeek,
}: UseEarningsCalendarOptions): EarningsCalendar {
  const [stored, dispatch] = useReducer(reducer, undefined, () => createState(week, initial));

  // Al cambiar de semana se empieza de cero en el mismo render (sin pintar nunca la anterior).
  let state = stored;
  if (stored.week !== week) {
    state = createState(week, initial);
    dispatch({ type: 'reset', state });
  }

  const fetchRef = useRef(fetchWeek);
  useEffect(() => {
    fetchRef.current = fetchWeek;
  });

  const controllerRef = useRef<AbortController | null>(null);
  const inFlight = useRef(false);
  const lastAttemptAt = useRef(0);

  // Una señal por semana: al cambiarla o desmontar, todo lo pendiente se cancela.
  useEffect(() => {
    const controller = new AbortController();
    controllerRef.current = controller;
    inFlight.current = false;
    lastAttemptAt.current = Date.now();
    return () => controller.abort();
  }, [week]);

  const fetchNow = useCallback(async () => {
    const controller = controllerRef.current;
    if (!controller || controller.signal.aborted || inFlight.current) return;
    inFlight.current = true;
    dispatch({ type: 'start', week });
    try {
      const response = await fetchRef.current(week, controller.signal);
      if (controller.signal.aborted) return;
      if (!isCalendarResponse(response)) throw new Error('Respuesta del calendario no válida');
      dispatch({ type: 'ok', week, response });
    } catch {
      if (!controller.signal.aborted) dispatch({ type: 'fail', week });
    } finally {
      if (controllerRef.current === controller) {
        inFlight.current = false;
        lastAttemptAt.current = Date.now();
      }
    }
  }, [week]);

  const retry = useCallback(() => {
    dispatch({ type: 'retry', week });
    void fetchNow();
  }, [week, fetchNow]);

  // Si el servidor pidió otra semana, esta se pide nada más montarse.
  const serverWeek = initial.week;
  useEffect(() => {
    if (serverWeek !== week) void fetchNow();
  }, [serverWeek, week, fetchNow]);

  const busy = isBusy(state.response);
  const { slow } = state;

  // Sondeo: mientras se descarga por primera vez, la semana cada 3 s, en pausa con la pestaña oculta
  // y hasta un máximo de 45 s.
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
        if (document.visibilityState === 'visible') await fetchNow();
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
      dispatch({ type: 'slow', week });
    }, POLL_MAX_MS);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(stop);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [busy, slow, week, fetchNow]);

  // Refresco periódico: 15 minutos después de la última petición, si la pestaña se ve.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (document.visibilityState === 'visible') void fetchNow();
    }, REFRESH_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [fetchNow, state.attempts]);

  // Al volver a la pestaña tras más de 15 minutos sin refrescar (el temporizador no actúa con la
  // pestaña oculta).
  useEffect(() => {
    const onVisibilityChange = () => {
      if (
        document.visibilityState === 'visible' &&
        Date.now() - lastAttemptAt.current >= REFRESH_INTERVAL_MS
      ) {
        void fetchNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [fetchNow]);

  return {
    response: state.response,
    failed: state.failed,
    loading: state.loading,
    busy,
    slow,
    retry,
  };
}
