// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoRefresh, REFRESH_INTERVAL_MS, RetryButton } from './auto-refresh';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  refresh.mockReset();
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('AutoRefresh', () => {
  it('vuelve a pedir la página cada minuto', async () => {
    render(<AutoRefresh />);

    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS - 1));
    expect(refresh).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('admite otro intervalo', async () => {
    render(<AutoRefresh intervalMs={15_000} />);

    await act(() => vi.advanceTimersByTimeAsync(15_000));

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('no refresca si la pestaña no está visible', async () => {
    setVisibility('hidden');
    render(<AutoRefresh />);

    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 3));

    expect(refresh).not.toHaveBeenCalled();
  });

  it('deja de refrescar al desmontarse', async () => {
    const { unmount } = render(<AutoRefresh />);
    unmount();

    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS * 2));

    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('RetryButton', () => {
  it('pide la página de nuevo al pulsarlo', async () => {
    render(<RetryButton />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    });

    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
