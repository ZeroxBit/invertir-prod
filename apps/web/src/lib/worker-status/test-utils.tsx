import type { HealthStatus, WorkerHealth } from '@invertir/shared';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import type { ApiHealthResult } from '@/lib/api-health';
import { WorkerStatusProvider } from './provider';
import { WorkerStatusStore } from './store';

/** Un `HealthStatus` sano; con `worker` indefinido no trae el campo (una API anterior). */
export function makeHealth(worker?: WorkerHealth): HealthStatus {
  return {
    status: 'ok',
    timestamp: '2026-12-09T15:00:00.000Z',
    uptimeSeconds: 120,
    services: { database: 'up', redis: 'up' },
    ...(worker ? { worker } : {}),
  };
}

/** Resultado de consultar `/health` con la API en línea y ese estado del worker. */
export function onlineWith(status?: WorkerHealth['status']): ApiHealthResult {
  const worker = status
    ? { status, lastHeartbeat: status === 'up' ? '2026-12-09T14:59:58.000Z' : null }
    : undefined;
  return { state: 'online', health: makeHealth(worker) };
}

/**
 * Almacén del estado del worker con una consulta simulada. `setWorker` decide qué contestará la
 * próxima consulta (`undefined` = la API no trae el campo; `'offline'` = la API no responde).
 */
export function setupWorkerStatus(initial?: WorkerHealth['status'] | 'offline') {
  let next: WorkerHealth['status'] | 'offline' | undefined = initial;
  const fetchHealth = vi.fn(async (): Promise<ApiHealthResult> =>
    next === 'offline' ? { state: 'offline', health: null } : onlineWith(next),
  );
  const store = new WorkerStatusStore({ fetchHealth });
  return {
    store,
    fetchHealth,
    setWorker(status: WorkerHealth['status'] | 'offline' | undefined) {
      next = status;
    },
  };
}

/** Renderiza un componente dentro del proveedor del estado del worker. */
export function renderWithWorker(ui: ReactElement, store: WorkerStatusStore) {
  return render(<WorkerStatusProvider store={store}>{ui}</WorkerStatusProvider>);
}
