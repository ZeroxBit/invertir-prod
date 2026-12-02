'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { COMPARE_PARAM, compareHref, parseCompare } from './lib/compare';

/** Evento propio: `history.replaceState` no avisa a nadie de que la dirección cambió. */
const URL_EVENT = 'invertir:comparar';

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange);
  window.addEventListener(URL_EVENT, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(URL_EVENT, onChange);
  };
}

const getSnapshot = (): string =>
  new URLSearchParams(window.location.search).get(COMPARE_PARAM) ?? '';

/**
 * Símbolos comparados (`?comparar=MSFT,SPY`), con el estado en la URL: se lee de ella y se escribe
 * con `history.replaceState` (Next lo integra con su router sin recargar nada), así la dirección es
 * navegable y compartible. En el servidor y al hidratar vale `initial` (el parámetro con el que el
 * servidor pintó la página); después, la dirección real. Los símbolos inválidos, repetidos o de
 * más y el propio símbolo principal se ignoran.
 */
export function useCompareParam(main: string, initial: string | undefined) {
  const raw = useSyncExternalStore(subscribe, getSnapshot, () => initial ?? '');
  const symbols = useMemo(() => parseCompare(raw, main), [raw, main]);
  const setSymbols = useCallback((next: readonly string[]) => {
    const { pathname, search } = window.location;
    window.history.replaceState(null, '', compareHref(pathname, search, next));
    window.dispatchEvent(new Event(URL_EVENT));
  }, []);
  return [symbols, setSymbols] as const;
}
