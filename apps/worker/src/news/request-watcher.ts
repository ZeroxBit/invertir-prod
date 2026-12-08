import { isValidSymbol, normalizeSymbol, type NewsRequest } from '@invertir/shared';

import { throttle } from '../common/throttle';
import { NEWS_PENDING_POLL_MS, NEWS_STUCK_LOADING_MS } from '../constants';
import { describeError } from '../jobs/errors';
import type { JobLogger } from '../jobs/types';
import type { ChannelSubscription } from '../redis/channel-subscription';
import type { NewsQueuePort } from './queue-port';
import type { NewsStore } from './store';

/** Dependencias de {@link NewsRequestWatcher}. */
export interface NewsRequestWatcherDeps {
  subscription: ChannelSubscription;
  store: NewsStore;
  queue: NewsQueuePort;
  logger: JobLogger;
  now?: () => Date;
  /** Cada cuánto se recogen las pendientes de la BD; 1 minuto por defecto. */
  pollMs?: number;
  /** Antigüedad de un `loading` para darlo por atascado (tras el arranque); 3 minutos por defecto. */
  stuckAfterMs?: number;
}

/**
 * Atiende las solicitudes de noticias de la API. La BD es la fuente de verdad y Redis solo avisa:
 *
 * - cada aviso de `NEWS_REQUEST_CHANNEL` encola la descarga de su símbolo;
 * - además, al arrancar, al reconectar y cada minuto recoge de la BD las solicitudes pendientes
 *   (`requested_at` no nulo), por si se perdió un aviso o el worker estaba parado, y recupera los
 *   `loading` atascados: al arrancar, TODOS (el worker que los descargaba murió con el proceso);
 *   después, los de más de 3 minutos.
 *
 * Hay un job por símbolo como mucho a la vez (el `jobId` lo garantiza). Una solicitud que llega
 * mientras se descarga ese símbolo no se pierde: queda pendiente en la BD y la recogida de cada
 * minuto la encuentra.
 */
export class NewsRequestWatcher {
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: NewsRequestWatcherDeps) {}

  async start(): Promise<void> {
    const logError = throttle(
      (error: unknown) =>
        this.deps.logger.warn(
          `Error en la suscripción a solicitudes de noticias: ${describeError(error)}`,
        ),
      30_000,
    );
    await this.deps.subscription.start({
      onMessage: (raw) => void this.onMessage(raw),
      onReconnect: () => {
        this.deps.logger.log(
          'Suscripción a solicitudes de noticias restablecida: se recogen las pendientes',
        );
        void this.pickPending();
      },
      onError: logError,
    });
    await this.pickPending({ startup: true });
    this.timer = setInterval(
      () => void this.pickPending(),
      this.deps.pollMs ?? NEWS_PENDING_POLL_MS,
    );
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.deps.subscription.stop();
  }

  /**
   * Encola las descargas pendientes de la BD y las recuperaciones de `loading` atascados. Nunca lanza.
   *
   * @param startup En el arranque se recuperan todos los `loading`, sea cual sea su antigüedad.
   * @returns Los símbolos que se encolaron.
   */
  async pickPending({ startup = false }: { startup?: boolean } = {}): Promise<string[]> {
    const { store, queue, logger } = this.deps;
    const now = (this.deps.now ?? (() => new Date()))();
    const enqueued: string[] = [];
    try {
      const pending = await store.listPending();
      for (const symbol of pending) {
        if (await queue.enqueueLoad({ symbol, trigger: 'request' })) enqueued.push(symbol);
      }
      const olderThan = startup
        ? now
        : new Date(now.getTime() - (this.deps.stuckAfterMs ?? NEWS_STUCK_LOADING_MS));
      for (const symbol of await store.listStuckLoading(olderThan)) {
        if (pending.includes(symbol)) continue;
        if (await queue.enqueueLoad({ symbol, trigger: 'recovery' })) {
          enqueued.push(symbol);
          logger.warn(`${symbol}: las noticias estaban cargándose y no terminaron; se recuperan`);
        }
      }
      if (enqueued.length > 0) {
        logger.log(`Solicitudes de noticias recogidas de la BD: ${enqueued.join(', ')}`);
      }
    } catch (error) {
      logger.warn(`No se pudieron recoger las solicitudes de noticias: ${describeError(error)}`);
    }
    return enqueued;
  }

  private async onMessage(raw: string): Promise<void> {
    const request = parseNewsRequest(raw);
    if (!request) {
      this.deps.logger.warn('Solicitud de noticias con un formato no válido: se ignora');
      return;
    }
    try {
      await this.deps.queue.enqueueLoad({ symbol: request.symbol, trigger: 'request' });
    } catch (error) {
      // La solicitud queda en la BD: la recogida periódica la encontrará.
      this.deps.logger.warn(
        `${request.symbol}: no se pudo encolar la descarga (se reintentará en la recogida): ${describeError(error)}`,
      );
    }
  }
}

/** Interpreta un aviso del canal; `undefined` si no es un {@link NewsRequest} válido. */
export function parseNewsRequest(raw: string): NewsRequest | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { symbol, at } = value as Record<string, unknown>;
    if (typeof symbol !== 'string' || typeof at !== 'string') return undefined;
    const normalized = normalizeSymbol(symbol);
    if (!isValidSymbol(normalized)) return undefined;
    return { symbol: normalized, at };
  } catch {
    return undefined;
  }
}
