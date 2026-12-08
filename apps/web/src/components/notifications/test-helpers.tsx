import type { NotificationItem } from '@invertir/shared';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { vi } from 'vitest';
import { BrowserNotifier, type NotificationApi } from '@/lib/alerts/browser-notifications';
import { NotificationsProvider } from '@/lib/alerts/provider';
import {
  NotificationsStore,
  type NotificationsApi,
  type NotificationsConnectionStatus,
  type NotificationsRealtime,
} from '@/lib/alerts/notifications-store';
import { makeNotification, makeNotificationsResponse } from '@/lib/alerts/test-utils';

/** Tiempo real simulado: reparte avisos y cambios de estado a mano. */
export class FakeRealtime implements NotificationsRealtime {
  status: NotificationsConnectionStatus = 'online';
  private readonly items = new Set<(item: NotificationItem) => void>();
  private readonly statuses = new Set<() => void>();

  subscribeNotifications = (listener: (item: NotificationItem) => void) => {
    this.items.add(listener);
    return () => void this.items.delete(listener);
  };

  subscribeStatus = (listener: () => void) => {
    this.statuses.add(listener);
    return () => void this.statuses.delete(listener);
  };

  getStatus = () => this.status;

  push(item: NotificationItem): void {
    for (const listener of [...this.items]) listener(item);
  }

  setStatus(status: NotificationsConnectionStatus): void {
    this.status = status;
    for (const listener of [...this.statuses]) listener();
  }
}

/** Aviso con la fecha creciente según el id (como en la API). */
export function note(id: number, overrides: Partial<NotificationItem> = {}): NotificationItem {
  return makeNotification(id, {
    createdAt: new Date(Date.UTC(2026, 11, 2, 15, id)).toISOString(),
    ...overrides,
  });
}

export interface Harness {
  store: NotificationsStore;
  realtime: FakeRealtime;
  list: ReturnType<typeof vi.fn<NotificationsApi['list']>>;
  markRead: ReturnType<typeof vi.fn<NotificationsApi['markRead']>>;
  /** `Notification` simulada del navegador y las que se crearon. */
  browser: BrowserNotifier;
  shown: string[];
}

/** Almacén de avisos con API y tiempo real simulados, y un notificador del navegador simulado. */
export function makeHarness(
  first: NotificationItem[] = [],
  permission: NotificationPermission = 'default',
): Harness {
  const realtime = new FakeRealtime();
  const list = vi.fn<NotificationsApi['list']>(async () => makeNotificationsResponse(first));
  const markRead = vi.fn<NotificationsApi['markRead']>(async () => ({ unreadCount: 0 }));
  const store = new NotificationsStore({ api: { list, markRead }, realtime });
  const shown: string[] = [];
  const api = class {
    static permission = permission;
    static requestPermission = vi.fn(async () => 'granted' as const);
    onclick = null;
    constructor(title: string, options?: NotificationOptions) {
      shown.push(`${options?.tag}|${title}`);
    }
    close() {}
  } as unknown as NotificationApi;
  const browser = new BrowserNotifier({
    api,
    storage: { getItem: () => null, setItem: () => {} },
  });
  return { store, realtime, list, markRead, browser, shown };
}

/** Renderiza dentro del proveedor de avisos con el almacén de pruebas. */
export function renderWithNotifications(ui: ReactElement, harness: Harness) {
  return render(
    <NotificationsProvider store={harness.store} browser={harness.browser}>
      {ui}
    </NotificationsProvider>,
  );
}
