// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BROWSER_NOTIFICATIONS_KEY,
  BrowserNotifier,
  type NotificationApi,
} from '@/lib/alerts/browser-notifications';
import { NotificationsProvider } from '@/lib/alerts/provider';
import { NotificationsStore } from '@/lib/alerts/notifications-store';
import { makeNotificationsResponse } from '@/lib/alerts/test-utils';
import { BrowserNotificationsCard } from './browser-notifications-card';

afterEach(cleanup);

function setup(
  permission: NotificationPermission | 'unsupported',
  options: { stored?: string; onRequest?: NotificationPermission } = {},
) {
  const { onRequest = 'granted' } = options;
  const data: Record<string, string> = options.stored
    ? { [BROWSER_NOTIFICATIONS_KEY]: options.stored }
    : {};
  const requestPermission = vi.fn(async () => {
    (api as unknown as { permission: string }).permission = onRequest;
    return onRequest;
  });
  const api =
    permission === 'unsupported'
      ? null
      : (class {
          static permission = permission;
          static requestPermission = requestPermission;
        } as unknown as NotificationApi);
  const browser = new BrowserNotifier({
    api,
    storage: {
      getItem: (key) => data[key] ?? null,
      setItem: (key, value) => void (data[key] = value),
    },
  });
  const store = new NotificationsStore({
    api: {
      list: async () => makeNotificationsResponse(),
      markRead: async () => ({ unreadCount: 0 }),
    },
  });
  render(
    <NotificationsProvider store={store} browser={browser}>
      <BrowserNotificationsCard />
    </NotificationsProvider>,
  );
  return { requestPermission, data };
}

describe('BrowserNotificationsCard', () => {
  it('explica que solo llegan con la web abierta en alguna pestaña', () => {
    setup('default');

    expect(screen.getByRole('heading', { name: 'Notificaciones del navegador' })).toBeTruthy();
    expect(
      screen.getByText(/Solo llegan mientras Invertir Pro esté abierto en alguna pestaña/),
    ).toBeTruthy();
  });

  it('NUNCA pide el permiso al cargar: solo al pulsar el botón', async () => {
    const { requestPermission } = setup('default');

    expect(requestPermission).not.toHaveBeenCalled();
    expect(screen.getByText('Al activarlas, el navegador te pedirá permiso.')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Activar notificaciones' }));
    });

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Activadas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Desactivar notificaciones' })).toBeTruthy();
    expect(screen.getByText(/verás un solo aviso por alerta/)).toBeTruthy();
  });

  it('si el usuario deniega el permiso en el diálogo del navegador, lo explica', async () => {
    setup('default', { onRequest: 'denied' });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Activar notificaciones' }));
    });

    expect(screen.getByText('Bloqueadas')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain(
      'Bloqueaste las notificaciones de este sitio',
    );
    expect(screen.queryByRole('button', { name: 'Activar notificaciones' })).toBeNull();
  });

  it('con el permiso ya denegado no ofrece el botón y dice cómo desbloquearlas', () => {
    const { requestPermission } = setup('denied');

    expect(screen.getByText('Bloqueadas')).toBeTruthy();
    expect(screen.getByRole('note').textContent).toContain('ajustes del navegador');
    expect(screen.queryByRole('button', { name: 'Activar notificaciones' })).toBeNull();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('en un navegador sin notificaciones lo dice con un texto claro', () => {
    setup('unsupported');

    expect(screen.getByText('No disponibles')).toBeTruthy();
    expect(screen.getByText(/no permite notificaciones/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('con el permiso concedido: se pueden desactivar y volver a activar sin pedir permiso otra vez', async () => {
    const { requestPermission, data } = setup('granted');
    expect(screen.getByText('Activadas')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Desactivar notificaciones' }));
    expect(screen.getByText('Desactivadas')).toBeTruthy();
    expect(data[BROWSER_NOTIFICATIONS_KEY]).toBe('off');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Activar notificaciones' }));
    });
    expect(screen.getByText('Activadas')).toBeTruthy();
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('recuerda que el usuario las desactivó', () => {
    setup('granted', { stored: 'off' });

    expect(screen.getByText('Desactivadas')).toBeTruthy();
    expect(screen.getByText(/siguen apareciendo en la campana/)).toBeTruthy();
  });

  it('sin proveedor no rompe: queda como no disponible', () => {
    render(<BrowserNotificationsCard />);

    expect(screen.getByText('No disponibles')).toBeTruthy();
  });
});
