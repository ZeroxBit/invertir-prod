import type { NotificationItem } from '@invertir/shared';
import { instrumentHref } from '@/lib/links';
import { notificationDetail, notificationTitle } from './status';

/**
 * Estado de las notificaciones del navegador:
 *
 * - `checking`: todavía no se sabe (servidor o hidratación);
 * - `unsupported`: el navegador no las tiene o la página no es un contexto seguro (HTTPS o localhost);
 * - `prompt`: no se ha pedido el permiso (nunca se pide al cargar la página);
 * - `denied`: el usuario las bloqueó en el navegador; solo él puede desbloquearlas;
 * - `on`: permiso concedido y activadas;
 * - `off`: permiso concedido pero el usuario las desactivó aquí.
 */
export type BrowserNotificationsState =
  'checking' | 'unsupported' | 'prompt' | 'denied' | 'on' | 'off';

/** Clave de `localStorage` donde se recuerda que el usuario las desactivó. */
export const BROWSER_NOTIFICATIONS_KEY = 'invertir:avisos-del-navegador';

/** Lo mínimo que se usa de `Notification` (permite simularlo en los tests). */
export interface NotificationApi {
  permission: NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  new (
    title: string,
    options?: NotificationOptions,
  ): {
    onclick: ((event: Event) => void) | null;
    close(): void;
  };
}

/** Lo mínimo que se usa de `localStorage`. */
export interface PreferenceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface BrowserNotifierOptions {
  /** Implementación de `Notification`; por defecto la del navegador (o ninguna). */
  api?: NotificationApi | null;
  /** Dónde recordar si están desactivadas; por defecto `localStorage`. */
  storage?: PreferenceStorage | null;
  /** Qué hacer al pulsar una notificación (por defecto, enfocar la ventana e ir a la ficha). */
  open?: (href: string) => void;
}

function browserApi(): NotificationApi | null {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') return null;
  // Fuera de un contexto seguro el navegador no deja pedir el permiso.
  if (window.isSecureContext === false) return null;
  return Notification as unknown as NotificationApi;
}

function browserStorage(): PreferenceStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function openInTab(href: string): void {
  window.focus();
  window.location.assign(href);
}

/** Etiqueta de la notificación de un aviso: el mismo `id` de varias pestañas se funde en una sola. */
export function notificationTag(item: Pick<NotificationItem, 'id'>): string {
  return `invertir-alerta-${item.id}`;
}

/**
 * Notificaciones del navegador para los avisos de alertas. Son opcionales: nunca se pide el permiso
 * al cargar, solo cuando el usuario pulsa el botón de la página de alertas. Solo llegan si la web
 * está abierta en alguna pestaña (no hay servidor de notificaciones push).
 *
 * Con varias pestañas abiertas, cada una recibe el aviso por el WebSocket, pero todas crean la
 * notificación con la misma `tag` (por id), así que el sistema muestra una sola.
 */
export class BrowserNotifier {
  private readonly api: NotificationApi | null;
  private readonly storage: PreferenceStorage | null;
  private readonly open: (href: string) => void;
  private readonly listeners = new Set<() => void>();
  private state: BrowserNotificationsState = 'checking';

  constructor(options: BrowserNotifierOptions = {}) {
    this.api = options.api === undefined ? browserApi() : options.api;
    this.storage = options.storage === undefined ? browserStorage() : options.storage;
    this.open = options.open ?? openInTab;
    this.state = this.compute();
  }

  getSnapshot = (): BrowserNotificationsState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** Vuelve a leer el permiso (el usuario pudo cambiarlo en los ajustes del navegador). */
  refresh(): void {
    this.update();
  }

  /**
   * Activa las notificaciones. Si aún no hay permiso, lo pide (esto SOLO debe llamarse desde un
   * clic del usuario). Con el permiso ya concedido solo las vuelve a activar.
   */
  async enable(): Promise<void> {
    const api = this.api;
    if (!api) return;
    if (api.permission === 'default') {
      try {
        await api.requestPermission();
      } catch {
        // Un navegador que no deja pedirlo: se queda como esté.
      }
    }
    if (api.permission === 'granted') this.storage?.setItem(BROWSER_NOTIFICATIONS_KEY, 'on');
    this.update();
  }

  /** Las desactiva en este navegador (el permiso sigue concedido). */
  disable(): void {
    this.storage?.setItem(BROWSER_NOTIFICATIONS_KEY, 'off');
    this.update();
  }

  /** Muestra la notificación de un aviso, si están activadas. Nunca lanza. */
  notify(item: NotificationItem): void {
    const api = this.api;
    if (!api || this.compute() !== 'on') return;
    try {
      const notification = new api(notificationTitle(item), {
        body: notificationDetail(item),
        tag: notificationTag(item),
        lang: 'es-MX',
      });
      notification.onclick = () => {
        notification.close();
        this.open(instrumentHref(item.data.symbol));
      };
    } catch {
      // Algunos navegadores móviles no permiten `new Notification`: no es un error de la web.
    }
  }

  private compute(): BrowserNotificationsState {
    const api = this.api;
    if (!api) return 'unsupported';
    if (api.permission === 'denied') return 'denied';
    if (api.permission === 'default') return 'prompt';
    return this.storage?.getItem(BROWSER_NOTIFICATIONS_KEY) === 'off' ? 'off' : 'on';
  }

  private update(): void {
    const next = this.compute();
    if (next === this.state) return;
    this.state = next;
    for (const listener of [...this.listeners]) listener();
  }
}

/** Texto de apoyo para cada estado de las notificaciones del navegador. */
export const BROWSER_NOTIFICATIONS_TEXT = {
  intro:
    'Recibe un aviso del sistema cuando se dispare una alerta. Solo llegan mientras Invertir Pro esté abierto en alguna pestaña del navegador: no hay avisos con la web cerrada.',
  unsupported:
    'Este navegador no permite notificaciones (o la página no usa una conexión segura). Los avisos siguen apareciendo en la campana.',
  denied:
    'Bloqueaste las notificaciones de este sitio. Para recibirlas, permítelas en los ajustes del navegador (el candado junto a la dirección) y recarga la página.',
  off: 'Las notificaciones del navegador están desactivadas aquí. Los avisos siguen apareciendo en la campana.',
  on: 'Las notificaciones del navegador están activadas. Con varias pestañas abiertas verás un solo aviso por alerta.',
  prompt: 'Al activarlas, el navegador te pedirá permiso.',
} as const;
