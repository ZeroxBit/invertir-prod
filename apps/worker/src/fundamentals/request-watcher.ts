import { isValidSymbol, normalizeSymbol, type FundamentalsRequest } from '@invertir/shared';
import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';

import { throttle } from '../common/throttle';
import type { WorkerConfig } from '../config/env.schema';
import {
  FUNDAMENTALS_PENDING_POLL_MS,
  FUNDAMENTALS_QUEUE_PORT,
  FUNDAMENTALS_STORE,
  FUNDAMENTALS_STUCK_LOADING_MS,
  REDIS_CHANNELS,
  WORKER_CONFIG,
} from '../constants';
import { describeError } from '../jobs/errors';
import type { JobLogger } from '../jobs/types';
import { RedisChannelSubscription, type ChannelSubscription } from '../redis/channel-subscription';
import type { RedisChannels } from '../redis/redis-options';
import type { FundamentalsQueuePort } from './queue-port';
import type { FundamentalsStore } from './store';

/** Dependencias de {@link FundamentalsRequestWatcher}. */
export interface RequestWatcherDeps {
  subscription: ChannelSubscription;
  store: FundamentalsStore;
  queue: FundamentalsQueuePort;
  logger: JobLogger;
  now?: () => Date;
  /** Cada cuánto se recogen las pendientes de la BD; 1 minuto por defecto. */
  pollMs?: number;
  /** Antigüedad de un `loading` para darlo por atascado; 10 minutos por defecto. */
  stuckAfterMs?: number;
}

/**
 * Atiende las solicitudes de fundamentales de la API. La BD es la fuente de verdad y Redis solo
 * avisa:
 *
 * - cada aviso de `FUNDAMENTALS_REQUEST_CHANNEL` encola la carga de su símbolo;
 * - además, al arrancar, al reconectar y cada minuto recoge de la BD las solicitudes pendientes
 *   (`requested_at` posterior a `sec_fetched_at`), por si se perdió un aviso o el worker estaba
 *   parado, y recupera los `loading` de más de 10 minutos (el worker que los cargaba murió).
 *
 * Hay un job por símbolo como mucho a la vez (el `jobId` lo garantiza).
 */
export class FundamentalsRequestWatcher {
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: RequestWatcherDeps) {}

  async start(): Promise<void> {
    const logError = throttle(
      (error: unknown) =>
        this.deps.logger.warn(
          `Error en la suscripción a solicitudes de fundamentales: ${describeError(error)}`,
        ),
      30_000,
    );
    await this.deps.subscription.start({
      onMessage: (raw) => void this.onMessage(raw),
      onReconnect: () => {
        this.deps.logger.log(
          'Suscripción a solicitudes de fundamentales restablecida: se recogen las pendientes',
        );
        void this.pickPending();
      },
      onError: logError,
    });
    await this.pickPending();
    this.timer = setInterval(
      () => void this.pickPending(),
      this.deps.pollMs ?? FUNDAMENTALS_PENDING_POLL_MS,
    );
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    await this.deps.subscription.stop();
  }

  /**
   * Encola las cargas pendientes de la BD y las recuperaciones de `loading` atascados. Nunca lanza.
   *
   * @returns Los símbolos que se encolaron.
   */
  async pickPending(): Promise<string[]> {
    const { store, queue, logger } = this.deps;
    const now = (this.deps.now ?? (() => new Date()))();
    const enqueued: string[] = [];
    try {
      const pending = await store.listPending();
      for (const symbol of pending) {
        if (await queue.enqueueLoad({ symbol, trigger: 'request' })) enqueued.push(symbol);
      }
      const olderThan = new Date(
        now.getTime() - (this.deps.stuckAfterMs ?? FUNDAMENTALS_STUCK_LOADING_MS),
      );
      for (const symbol of await store.listStuckLoading(olderThan)) {
        if (pending.includes(symbol)) continue;
        if (await queue.enqueueLoad({ symbol, trigger: 'recovery' })) {
          enqueued.push(symbol);
          logger.warn(`${symbol}: llevaba más de 10 minutos cargando; se recupera`);
        }
      }
      if (enqueued.length > 0) {
        logger.log(`Solicitudes de fundamentales recogidas de la BD: ${enqueued.join(', ')}`);
      }
    } catch (error) {
      logger.warn(
        `No se pudieron recoger las solicitudes de fundamentales: ${describeError(error)}`,
      );
    }
    return enqueued;
  }

  private async onMessage(raw: string): Promise<void> {
    const request = parseFundamentalsRequest(raw);
    if (!request) {
      this.deps.logger.warn('Solicitud de fundamentales con un formato no válido: se ignora');
      return;
    }
    try {
      await this.deps.queue.enqueueLoad({ symbol: request.symbol, trigger: 'request' });
    } catch (error) {
      // La solicitud queda en la BD: la recogida periódica la encontrará.
      this.deps.logger.warn(
        `${request.symbol}: no se pudo encolar la carga (se reintentará en la recogida): ${describeError(error)}`,
      );
    }
  }
}

/** Interpreta un aviso del canal; `undefined` si no es un {@link FundamentalsRequest} válido. */
export function parseFundamentalsRequest(raw: string): FundamentalsRequest | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { symbol, reason, at } = value as Record<string, unknown>;
    if (typeof symbol !== 'string') return undefined;
    const normalized = normalizeSymbol(symbol);
    if (!isValidSymbol(normalized)) return undefined;
    if (reason !== 'missing' && reason !== 'stale') return undefined;
    if (typeof at !== 'string') return undefined;
    return { symbol: normalized, reason, at };
  } catch {
    return undefined;
  }
}

/** Servicio de Nest: arranca el vigilante con una conexión dedicada a Redis y registra la comprobación diaria. */
@Injectable()
export class FundamentalsWatcherService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private watcher: FundamentalsRequestWatcher | undefined;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(FUNDAMENTALS_STORE) private readonly store: FundamentalsStore,
    @Inject(FUNDAMENTALS_QUEUE_PORT) private readonly queue: FundamentalsQueuePort,
    @Inject(REDIS_CHANNELS) private readonly channels: RedisChannels,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const logger = new Logger('Fundamentales');
    // Sin valores: el SEC_USER_AGENT lleva un correo personal y la clave de Finnhub es secreta.
    if (!this.config.secUserAgent) {
      logger.warn(
        'SEC_USER_AGENT no está definida: los datos fundamentales no están disponibles y las ' +
          'solicitudes terminarán en "unavailable". Defínela en el .env (nombre y correo de contacto)',
      );
    }
    if (!this.config.finnhubApiKey) {
      logger.log(
        'FINNHUB_API_KEY no está definida: se omite la parte de Finnhub (perfil, resultados, recomendaciones)',
      );
    }

    try {
      await this.queue.ensureDailyCheck();
    } catch (error) {
      logger.warn(`No se pudo registrar la comprobación diaria: ${describeError(error)}`);
    }

    this.watcher = new FundamentalsRequestWatcher({
      subscription: new RedisChannelSubscription(
        this.config.redisUrl,
        this.channels.fundamentalsRequest,
        'worker-fundamentals',
      ),
      store: this.store,
      queue: this.queue,
      logger,
    });
    // No se espera a Redis: si está caído, la suscripción se completa cuando vuelva.
    this.watcher.start().catch((error: unknown) => {
      logger.warn(
        `No se pudo suscribir a las solicitudes de fundamentales: ${describeError(error)}`,
      );
    });
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.watcher?.stop();
  }
}
