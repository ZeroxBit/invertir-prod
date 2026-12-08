// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { makeNotificationsResponse } from '@/lib/alerts/test-utils';
import { NotificationHistory } from './notification-history';
import { makeHarness, note, renderWithNotifications } from './test-helpers';

vi.mock('next/navigation', () => ({ usePathname: () => '/alertas' }));

afterEach(cleanup);

async function setup(first = [note(2), note(1)], extra: { nextCursor?: string | null } = {}) {
  const harness = makeHarness(first);
  harness.list.mockResolvedValue(
    makeNotificationsResponse(first, { nextCursor: extra.nextCursor ?? null }),
  );
  renderWithNotifications(<NotificationHistory />, harness);
  await act(async () => {
    await harness.store.refetch();
  });
  return harness;
}

describe('NotificationHistory', () => {
  it('lista los avisos del más reciente al más antiguo con su contador de no leídos', async () => {
    await setup();

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]?.querySelector('time')?.getAttribute('datetime')).toBe(note(2).createdAt);
    expect(screen.getByText('2 avisos sin leer.')).toBeTruthy();
  });

  it('"Cargar más" añade la página siguiente y desaparece al llegar al final', async () => {
    const harness = await setup([note(4), note(3)], { nextCursor: 'c1' });
    harness.list.mockResolvedValueOnce(makeNotificationsResponse([note(2), note(1)]));

    fireEvent.click(screen.getByRole('button', { name: 'Cargar más' }));

    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(4));
    expect(harness.list).toHaveBeenLastCalledWith({ cursor: 'c1', limit: 20 });
    expect(screen.queryByRole('button', { name: 'Cargar más' })).toBeNull();
  });

  it('un aviso nuevo en vivo aparece arriba sin duplicarse', async () => {
    const harness = await setup();

    act(() => harness.realtime.push(note(3)));
    act(() => harness.realtime.push(note(3)));

    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]?.querySelector('time')?.getAttribute('datetime')).toBe(note(3).createdAt);
  });

  it('marca todo como leído y desactiva el botón', async () => {
    const harness = await setup();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Marcar todo como leído' }));
    });

    expect(harness.markRead).toHaveBeenCalledTimes(1);
    expect(screen.getByText('No tienes avisos sin leer.')).toBeTruthy();
    expect(
      (screen.getByRole('button', { name: 'Marcar todo como leído' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it('un aviso con precio simulado lo dice', async () => {
    await setup([note(1, { simulated: true })]);

    expect(within(screen.getByRole('listitem')).getByText(/precio simulado/)).toBeTruthy();
  });

  it('sin avisos explica que aparecerán aquí', async () => {
    await setup([]);

    expect(screen.getByText(/Todavía no se ha disparado ninguna alerta/)).toBeTruthy();
  });

  it('si la API no responde lo dice, deja reintentar y se recupera', async () => {
    const harness = makeHarness([note(1)]);
    harness.list.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));
    renderWithNotifications(<NotificationHistory />, harness);
    await act(async () => {
      await harness.store.refetch();
    });
    expect(screen.getByRole('alert').textContent).toBe('No se pudo cargar el historial de avisos.');

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }));

    await waitFor(() => expect(screen.getAllByRole('listitem')).toHaveLength(1));
  });

  it('mientras carga muestra un estado de carga', () => {
    const harness = makeHarness();
    harness.list.mockImplementation(() => new Promise(() => {}));
    renderWithNotifications(<NotificationHistory />, harness);

    expect(document.querySelector('[aria-busy="true"]')?.textContent).toContain('Cargando avisos');
  });

  it('si falla marcar como leído, deshace el cambio y lo dice', async () => {
    const harness = await setup();
    harness.markRead.mockRejectedValueOnce(new ApiError(0, null, { kind: 'network' }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Marcar todo como leído' }));
    });

    expect(screen.getByRole('alert').textContent).toContain('No se pudo marcar como leído');
    expect(screen.getByText('2 avisos sin leer.')).toBeTruthy();
  });
});
