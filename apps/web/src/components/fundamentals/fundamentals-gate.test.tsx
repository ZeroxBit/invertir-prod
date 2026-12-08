// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FundamentalsGate } from './fundamentals-gate';
import { POLL_INTERVAL_MS, SLOW_AFTER_MS } from './fundamentals-loading';
import { RefreshingNote } from './refreshing-note';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockReset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const gate = (props: Partial<React.ComponentProps<typeof FundamentalsGate>> = {}) =>
  render(
    <FundamentalsGate status="ready" hasData={false} {...props}>
      <p>Contenido con datos</p>
    </FundamentalsGate>,
  );

describe('FundamentalsGate: con datos', () => {
  it.each(['ready', 'pending', 'loading', 'error', 'unavailable'] as const)(
    'si hay datos se muestran siempre, aunque el estado sea %s',
    (status) => {
      gate({ status, hasData: true, message: 'x' });

      expect(screen.getByText('Contenido con datos')).toBeTruthy();
      expect(screen.queryByText('Descargando los informes de la SEC…')).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );
});

describe.each(['pending', 'loading'] as const)('FundamentalsGate: %s sin datos', (status) => {
  it('dice "Descargando los informes de la SEC…" como estado accesible y ocupado', () => {
    gate({ status });

    const card = screen.getByRole('status');
    expect(card.textContent).toContain('Descargando los informes de la SEC…');
    expect(card.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText('Contenido con datos')).toBeNull();
  });

  it('vuelve a pedir la página cada 3 segundos', async () => {
    gate({ status });

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1));
    expect(refresh).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2));
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('antes de los 60 s no avisa de que tarda', async () => {
    gate({ status });

    await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS - 1));

    expect(screen.queryByText(/Está tardando más de lo normal/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reintentar' })).toBeNull();
  });

  it('a los 60 s avisa de que "Está tardando más de lo normal" y ofrece reintentar', async () => {
    gate({ status });

    await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));

    expect(screen.getByText('Está tardando más de lo normal.')).toBeTruthy();
    refresh.mockClear();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('el aviso lleva el mensaje de la descarga y no desaparece el estado de carga', async () => {
    gate({ status });
    await act(() => vi.advanceTimersByTimeAsync(SLOW_AFTER_MS));

    expect(screen.getByText('Descargando los informes de la SEC…')).toBeTruthy();
  });

  it('al desmontarse deja de pedir la página', async () => {
    const { unmount } = gate({ status });
    unmount();

    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 5));

    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('FundamentalsGate: unavailable y error', () => {
  it('unavailable muestra el mensaje de la API (IFRS, sin informes, sin configurar…)', () => {
    gate({
      status: 'unavailable',
      message:
        'La empresa presenta sus informes bajo IFRS (formulario 20-F), que aún no se admiten.',
    });

    expect(screen.getByText(/formulario 20-F/)).toBeTruthy();
    expect(screen.getByText('No hay datos fundamentales de esta empresa')).toBeTruthy();
    expect(screen.queryByText('Contenido con datos')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('unavailable sin mensaje da un texto por defecto', () => {
    gate({ status: 'unavailable' });

    expect(screen.getByText(/no tiene informes financieros/)).toBeTruthy();
  });

  it('error muestra el mensaje de la API, un botón de reintento y reintenta solo', async () => {
    gate({ status: 'error', message: 'La SEC no respondió. Se reintentará.' });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('La SEC no respondió. Se reintentará.');
    expect(screen.getByRole('button', { name: 'Reintentar' })).toBeTruthy();

    await act(() => vi.advanceTimersByTimeAsync(15_000));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('ready sin datos explica que no hay datos de este periodo', () => {
    gate({ status: 'ready', emptyText: 'Todavía no hay estados financieros.' });

    expect(screen.getByText('Todavía no hay estados financieros.')).toBeTruthy();
  });
});

describe('RefreshingNote', () => {
  it('con datos y estado loading avisa de la actualización y refresca cada 3 s', async () => {
    render(<RefreshingNote status="loading" />);

    expect(screen.getByRole('status').textContent).toBe('Actualizando los informes de la SEC…');
    await act(() => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each(['ready', 'pending', 'error', 'unavailable'] as const)(
    'con estado %s no pinta nada',
    (status) => {
      const { container } = render(<RefreshingNote status={status} />);

      expect(container.textContent).toBe('');
    },
  );
});
