'use client';

import { useSyncExternalStore } from 'react';
import { parsePreferences, readRawPreferences, type ChartPreferences } from './lib/preferences';

const EMPTY: ChartPreferences = Object.freeze({});

/** Última lectura: `getSnapshot` debe devolver el mismo objeto mientras el texto guardado no cambie. */
let cache: { raw: string | null; value: ChartPreferences } = { raw: null, value: EMPTY };

function getSnapshot(): ChartPreferences {
  const raw = readRawPreferences();
  if (raw === cache.raw) return cache.value;
  cache = { raw, value: parsePreferences(raw) };
  return cache.value;
}

const getServerSnapshot = (): ChartPreferences => EMPTY;

/** Avisa si otra pestaña cambia las preferencias. */
function subscribe(onChange: () => void): () => void {
  window.addEventListener('storage', onChange);
  return () => window.removeEventListener('storage', onChange);
}

/**
 * Preferencias guardadas del gráfico (tipo e intervalo). En el servidor, y al hidratar, son `{}`:
 * así el HTML del navegador coincide con el del servidor y los valores guardados se aplican justo
 * después. Sin `localStorage` siempre son `{}` (valores por defecto).
 */
export function useChartPreferences(): ChartPreferences {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
