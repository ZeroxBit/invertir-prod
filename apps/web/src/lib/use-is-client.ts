'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};

/**
 * `false` en el servidor y durante la hidratación; `true` ya en el navegador.
 *
 * Sirve para mostrar datos que solo existen en el navegador (zona horaria, tema…) sin provocar
 * diferencias de hidratación: el primer renderizado en el cliente coincide con el del servidor y
 * React vuelve a renderizar enseguida con `true`.
 */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
