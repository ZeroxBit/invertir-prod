'use client';

import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from 'react';
import { WorkerStatusStore, type WorkerStatus } from './store';

/**
 * Contexto con el almacén del estado del worker (uno por página). Sin proveedor vale `null` y el
 * estado es siempre `unknown`: los textos de siempre, sin consultar nada.
 */
const WorkerStatusContext = createContext<WorkerStatusStore | null>(null);

export interface WorkerStatusProviderProps {
  children: ReactNode;
  /** Almacén ya creado (para los tests); por defecto se crea uno que consulta la API real. */
  store?: WorkerStatusStore;
}

/**
 * Proveedor del estado del worker, en el layout raíz. No consulta nada por sí solo: el almacén
 * empieza a preguntar a `/health` cuando alguien lo lee con {@link useWorkerStatus}.
 */
export function WorkerStatusProvider({ children, store: provided }: WorkerStatusProviderProps) {
  const [store] = useState(() => provided ?? new WorkerStatusStore());
  return <WorkerStatusContext.Provider value={store}>{children}</WorkerStatusContext.Provider>;
}

const noSubscribe = () => () => {};
const unknown = (): WorkerStatus => 'unknown';

/**
 * Estado del worker (`up`, `down` o `unknown`). Leerlo activa la consulta periódica a `/health`
 * mientras el componente esté montado: úsalo solo en lo que de verdad espera al worker.
 *
 * En el servidor y durante la hidratación vale `unknown`, igual que sin proveedor, así que no hay
 * diferencias de hidratación: el aviso de "worker apagado" aparece después, ya en el navegador.
 */
export function useWorkerStatus(): WorkerStatus {
  const store = useContext(WorkerStatusContext);
  return useSyncExternalStore(
    store ? store.subscribe : noSubscribe,
    store ? store.getSnapshot : unknown,
    unknown,
  );
}
