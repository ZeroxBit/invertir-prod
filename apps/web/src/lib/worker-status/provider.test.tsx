// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkerStatusProvider, useWorkerStatus } from './provider';
import { WORKER_POLL_MS } from './store';
import { renderWithWorker, setupWorkerStatus } from './test-utils';

function Probe() {
  return <p data-testid="worker">{useWorkerStatus()}</p>;
}

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('useWorkerStatus', () => {
  it('sin proveedor es unknown y no consulta nada', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<Probe />);

    expect(screen.getByTestId('worker').textContent).toBe('unknown');
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('con proveedor pero sin nadie que lo lea no consulta', () => {
    const { store, fetchHealth } = setupWorkerStatus('down');
    renderWithWorker(<p>nada</p>, store);

    expect(fetchHealth).not.toHaveBeenCalled();
  });

  it('en el servidor (y al hidratar) es unknown aunque el almacén ya sepa que está apagado', async () => {
    const { store } = setupWorkerStatus('down');
    await store.refresh();
    expect(store.getSnapshot()).toBe('down');

    const html = renderToString(
      <WorkerStatusProvider store={store}>
        <Probe />
      </WorkerStatusProvider>,
    );

    expect(html).toContain('>unknown<');
  });

  it('lee el estado, consulta al montarse y se actualiza con cada consulta', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const { store, fetchHealth, setWorker } = setupWorkerStatus('down');
    const { unmount } = renderWithWorker(<Probe />, store);
    expect(screen.getByTestId('worker').textContent).toBe('unknown');

    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchHealth).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('worker').textContent).toBe('down');

    setWorker('up');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WORKER_POLL_MS);
    });
    expect(screen.getByTestId('worker').textContent).toBe('up');

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
