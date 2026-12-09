// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WORKER_POLL_MS, WorkerStatusProvider } from '@/lib/worker-status';
import { renderWithWorker, setupWorkerStatus } from '@/lib/worker-status/test-utils';
import { SiteFooter } from './site-footer';
import { WORKER_DOWN_FOOTER_TEXT, WorkerDownNote } from './worker-down-note';

// El estado de la API se consulta en el servidor (`connection()` de Next): aquí basta un marcador.
vi.mock('./api-status', () => ({ ApiStatus: () => <p>API en línea</p> }));

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

const settle = () =>
  act(async () => {
    await Promise.resolve();
  });

describe('WorkerDownNote', () => {
  it('con el worker apagado dice «Worker apagado: los precios no se actualizan.»', async () => {
    const { store } = setupWorkerStatus('down');
    renderWithWorker(<WorkerDownNote />, store);
    await settle();

    expect(screen.getByTestId('worker-down-note').textContent).toBe(
      'Worker apagado: los precios no se actualizan.',
    );
    expect(WORKER_DOWN_FOOTER_TEXT).toBe('Worker apagado: los precios no se actualizan.');
  });

  it.each(['up', 'unknown', undefined, 'offline'] as const)(
    'con el worker %s no pinta nada',
    async (worker) => {
      const { store } = setupWorkerStatus(worker);
      const { container } = renderWithWorker(<WorkerDownNote />, store);
      await settle();

      expect(container.textContent).toBe('');
    },
  );

  it('antes de la primera consulta no pinta nada', () => {
    const { store } = setupWorkerStatus('down');
    const { container } = renderWithWorker(<WorkerDownNote />, store);

    expect(container.textContent).toBe('');
  });

  it('aparece al apagarse y desaparece solo al arrancar el worker, con el sondeo compartido', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, setWorker, fetchHealth } = setupWorkerStatus('up');
    const { container } = renderWithWorker(<WorkerDownNote />, store);
    await settle();
    expect(container.textContent).toBe('');

    setWorker('down');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
    });
    expect(screen.getByTestId('worker-down-note')).toBeTruthy();

    setWorker('up');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
    });
    expect(container.textContent).toBe('');
    expect(fetchHealth).toHaveBeenCalledTimes(3);
  });

  it('sin proveedor del worker no pinta nada ni consulta', () => {
    const { container } = render(<WorkerDownNote />);

    expect(container.textContent).toBe('');
  });

  it('en el servidor no se ve aunque el almacén ya sepa que está apagado (sin diferencias de hidratación)', async () => {
    const { store } = setupWorkerStatus('down');
    await store.refresh();

    const html = renderToString(
      <WorkerStatusProvider store={store}>
        <WorkerDownNote />
      </WorkerStatusProvider>,
    );

    expect(html).toBe('');
  });
});

describe('SiteFooter: worker apagado', () => {
  it('añade la línea junto al estado de la API solo con el worker apagado', async () => {
    const down = setupWorkerStatus('down');
    renderWithWorker(<SiteFooter />, down.store);
    await settle();

    const footer = screen.getByRole('contentinfo');
    expect(footer.textContent).toContain('API en línea');
    expect(footer.textContent).toContain('Worker apagado: los precios no se actualizan.');

    cleanup();
    const up = setupWorkerStatus('up');
    renderWithWorker(<SiteFooter />, up.store);
    await settle();

    expect(screen.getByRole('contentinfo').textContent).not.toContain('Worker apagado');
    expect(screen.getByRole('contentinfo').textContent).toContain('API en línea');
  });

  it('sin proveedor del worker el pie queda como antes', () => {
    render(<SiteFooter />);

    expect(screen.getByRole('contentinfo').textContent).not.toContain('Worker');
  });
});
