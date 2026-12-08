'use client';

import { useSyncExternalStore } from 'react';

/** Cada cuánto cambia el instante que da {@link useNow}. */
export const NOW_TICK_MS = 15_000;

function subscribe(onChange: () => void): () => void {
  const timer = setInterval(onChange, NOW_TICK_MS);
  return () => clearInterval(timer);
}

/** El instante actual redondeado a {@link NOW_TICK_MS}: no cambia entre dos lecturas seguidas. */
function snapshot(): number {
  return Math.floor(Date.now() / NOW_TICK_MS) * NOW_TICK_MS;
}

/**
 * El instante actual (en milisegundos), que se renueva solo cada pocos segundos; `null` en el
 * servidor y durante la hidratación, para que el HTML del servidor y el primer pintado del navegador
 * coincidan (mismo motivo que {@link useIsClient}). Quien lo use no debe pintar "hace 3 min" ni
 * "Hoy" mientras sea `null`.
 */
export function useNow(): number | null {
  return useSyncExternalStore(subscribe, snapshot, () => null);
}
