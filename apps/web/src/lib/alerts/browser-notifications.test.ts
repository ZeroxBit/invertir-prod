import { describe, expect, it, vi } from 'vitest';
import {
  BROWSER_NOTIFICATIONS_KEY,
  BrowserNotifier,
  notificationTag,
  type NotificationApi,
  type PreferenceStorage,
} from './browser-notifications';
import { makeNotification } from './test-utils';

interface Created {
  title: string;
  options?: NotificationOptions;
  closed: boolean;
  onclick: ((event: Event) => void) | null;
}

/** `Notification` simulada: guarda las notificaciones creadas y deja decidir qué responde el permiso. */
function fakeApi(
  permission: NotificationPermission,
  onRequest: NotificationPermission = 'granted',
) {
  const created: Created[] = [];
  const requestPermission = vi.fn(async () => {
    api.permission = onRequest;
    return onRequest;
  });
  const api = class {
    static permission: NotificationPermission = permission;
    static requestPermission = requestPermission;
    title: string;
    options?: NotificationOptions;
    closed = false;
    onclick: ((event: Event) => void) | null = null;
    constructor(title: string, options?: NotificationOptions) {
      this.title = title;
      this.options = options;
      created.push(this);
    }
    close() {
      this.closed = true;
    }
  } as unknown as NotificationApi & { permission: NotificationPermission };
  return { api, created, requestPermission };
}

function memoryStorage(initial: Record<string, string> = {}): PreferenceStorage & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe('estado', () => {
  it('sin API de notificaciones (o sin contexto seguro) es "unsupported"', () => {
    expect(new BrowserNotifier({ api: null, storage: null }).getSnapshot()).toBe('unsupported');
  });

  it('según el permiso: prompt, denied, on', () => {
    const state = (permission: NotificationPermission) =>
      new BrowserNotifier({ api: fakeApi(permission).api, storage: memoryStorage() }).getSnapshot();

    expect(state('default')).toBe('prompt');
    expect(state('denied')).toBe('denied');
    expect(state('granted')).toBe('on');
  });

  it('con el permiso concedido pero desactivadas por el usuario es "off"', () => {
    const storage = memoryStorage({ [BROWSER_NOTIFICATIONS_KEY]: 'off' });
    const notifier = new BrowserNotifier({ api: fakeApi('granted').api, storage });

    expect(notifier.getSnapshot()).toBe('off');
  });
});

describe('activar', () => {
  it('nunca pide el permiso por sí solo: solo al llamar a enable()', () => {
    const { api, requestPermission } = fakeApi('default');

    const notifier = new BrowserNotifier({ api, storage: memoryStorage() });
    notifier.refresh();
    notifier.notify(makeNotification(1));

    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('enable() pide el permiso, lo recuerda y avisa a los oyentes', async () => {
    const { api, requestPermission } = fakeApi('default', 'granted');
    const storage = memoryStorage();
    const notifier = new BrowserNotifier({ api, storage });
    const listener = vi.fn();
    notifier.subscribe(listener);

    await notifier.enable();

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(notifier.getSnapshot()).toBe('on');
    expect(storage.data[BROWSER_NOTIFICATIONS_KEY]).toBe('on');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('si el usuario deniega el permiso, queda "denied" y no se guarda nada', async () => {
    const { api } = fakeApi('default', 'denied');
    const storage = memoryStorage();
    const notifier = new BrowserNotifier({ api, storage });

    await notifier.enable();

    expect(notifier.getSnapshot()).toBe('denied');
    expect(storage.data[BROWSER_NOTIFICATIONS_KEY]).toBeUndefined();
  });

  it('si el navegador cierra el diálogo sin responder, sigue en "prompt"', async () => {
    const { api } = fakeApi('default', 'default');
    const notifier = new BrowserNotifier({ api, storage: memoryStorage() });

    await notifier.enable();

    expect(notifier.getSnapshot()).toBe('prompt');
  });

  it('un navegador que lanza al pedir el permiso no rompe nada', async () => {
    const { api } = fakeApi('default');
    api.requestPermission = vi.fn().mockRejectedValue(new Error('no'));
    const notifier = new BrowserNotifier({ api, storage: memoryStorage() });

    await expect(notifier.enable()).resolves.toBeUndefined();
    expect(notifier.getSnapshot()).toBe('prompt');
  });

  it('con el permiso ya concedido, enable() solo reactiva y no vuelve a pedirlo', async () => {
    const { api, requestPermission } = fakeApi('granted');
    const storage = memoryStorage({ [BROWSER_NOTIFICATIONS_KEY]: 'off' });
    const notifier = new BrowserNotifier({ api, storage });

    await notifier.enable();

    expect(requestPermission).not.toHaveBeenCalled();
    expect(notifier.getSnapshot()).toBe('on');
  });

  it('sin soporte, enable() no hace nada', async () => {
    const notifier = new BrowserNotifier({ api: null, storage: null });

    await expect(notifier.enable()).resolves.toBeUndefined();
    expect(notifier.getSnapshot()).toBe('unsupported');
  });

  it('disable() las apaga sin quitar el permiso', () => {
    const { api } = fakeApi('granted');
    const storage = memoryStorage();
    const notifier = new BrowserNotifier({ api, storage });

    notifier.disable();

    expect(notifier.getSnapshot()).toBe('off');
    expect(api.permission).toBe('granted');
  });

  it('refresh() detecta que el usuario cambió el permiso en el navegador', () => {
    const { api } = fakeApi('granted');
    const notifier = new BrowserNotifier({ api, storage: memoryStorage() });
    expect(notifier.getSnapshot()).toBe('on');

    api.permission = 'denied';
    notifier.refresh();

    expect(notifier.getSnapshot()).toBe('denied');
  });
});

describe('notify', () => {
  it('crea la notificación con el título, el detalle y una etiqueta por id (una sola con varias pestañas)', () => {
    const { api, created } = fakeApi('granted');
    const notifier = new BrowserNotifier({ api, storage: memoryStorage() });

    notifier.notify(makeNotification(42));

    expect(created).toHaveLength(1);
    expect(created[0]?.title).toBe('AAPL: Precio por encima de 200 USD');
    expect(created[0]?.options).toMatchObject({
      tag: 'invertir-alerta-42',
      lang: 'es-MX',
    });
    expect(created[0]?.options?.body).toContain('precio');
    expect(notificationTag({ id: 42 })).toBe('invertir-alerta-42');
  });

  it('un aviso simulado lo dice en el cuerpo', () => {
    const { api, created } = fakeApi('granted');
    const notifier = new BrowserNotifier({ api, storage: memoryStorage() });

    notifier.notify(makeNotification(1, { simulated: true }));

    expect(created[0]?.options?.body).toContain('precio simulado');
  });

  it.each([
    ['sin permiso todavía', 'default'],
    ['con el permiso denegado', 'denied'],
  ] as const)('no muestra nada %s', (_name, permission) => {
    const { api, created } = fakeApi(permission);
    new BrowserNotifier({ api, storage: memoryStorage() }).notify(makeNotification(1));

    expect(created).toHaveLength(0);
  });

  it('no muestra nada si el usuario las desactivó', () => {
    const { api, created } = fakeApi('granted');
    const notifier = new BrowserNotifier({
      api,
      storage: memoryStorage({ [BROWSER_NOTIFICATIONS_KEY]: 'off' }),
    });

    notifier.notify(makeNotification(1));

    expect(created).toHaveLength(0);
  });

  it('al pulsarla cierra la notificación y abre la ficha del instrumento', () => {
    const { api, created } = fakeApi('granted');
    const open = vi.fn();
    const notifier = new BrowserNotifier({ api, storage: memoryStorage(), open });
    const eurUsd = makeNotification(2);
    eurUsd.data = { ...eurUsd.data, symbol: 'EUR/USD' };

    notifier.notify(eurUsd);
    created[0]?.onclick?.(new Event('click'));

    expect(created[0]?.closed).toBe(true);
    expect(open).toHaveBeenCalledExactlyOnceWith('/instrumento/EUR_USD');
  });

  it('un navegador que no deja crear notificaciones (móvil) no rompe la web', () => {
    const { api } = fakeApi('granted');
    const Throwing = class {
      static permission = 'granted' as const;
      static requestPermission = api.requestPermission;
      constructor() {
        throw new TypeError('Illegal constructor');
      }
    } as unknown as NotificationApi;
    const notifier = new BrowserNotifier({ api: Throwing, storage: memoryStorage() });

    expect(() => notifier.notify(makeNotification(1))).not.toThrow();
  });
});
