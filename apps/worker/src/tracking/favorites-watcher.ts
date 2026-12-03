import { FAVORITES_CHANNEL, type FavoritesEvent } from '@invertir/shared';
import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Redis } from 'ioredis';

import { Coalescer } from '../common/coalescer';
import { redactUrl } from '../common/redact';
import { throttle } from '../common/throttle';
import type { WorkerConfig } from '../config/env.schema';
import { STOP_SIGNAL, WORKER_CONFIG } from '../constants';
import { describeError } from '../jobs/errors';
import type { StopSignal } from '../jobs/stop-signal';
import type { JobLogger } from '../jobs/types';
import { parseRedisUrl } from '../redis/redis-options';
import { TrackingService } from './tracking.service';

/** Ventana en la que se agrupan los avisos de favoritos (alternar varias estrellas seguidas). */
export const FAVORITES_COALESCE_MS = 2000;
/** Cada cuánto se recalcula desde la BD aunque no llegue ningún aviso (por si se perdió uno). */
export const FAVORITES_REFRESH_MS = 5 * 60 * 1000;

/** Conexión de suscripción al canal de favoritos. */
export interface FavoritesSubscription {
  /**
   * Se suscribe al canal. `onMessage` recibe cada mensaje en bruto; `onReconnect`, cada vez que la
   * conexión se restablece tras una caída (no la primera conexión).
   */
  start(handlers: {
    onMessage(raw: string): void;
    onReconnect(): void;
    onError(error: unknown): void;
  }): Promise<void>;
  /** Cierra la conexión. */
  stop(): Promise<void>;
}

/** {@link FavoritesSubscription} sobre una conexión de ioredis dedicada (`SUBSCRIBE favorites`). */
export class RedisFavoritesSubscription implements FavoritesSubscription {
  private client: Redis | undefined;

  /** @param connectionName Nombre de la conexión en `CLIENT LIST` (los tests usan uno propio). */
  constructor(
    private readonly redisUrl: string,
    private readonly connectionName = 'worker-favorites',
  ) {}

  async start(handlers: {
    onMessage(raw: string): void;
    onReconnect(): void;
    onError(error: unknown): void;
  }): Promise<void> {
    const client = new Redis({
      ...parseRedisUrl(this.redisUrl),
      connectionName: this.connectionName,
      // Una conexión en modo suscriptor no puede dar error por reintentos de comandos: espera a Redis.
      maxRetriesPerRequest: null,
    });
    this.client = client;
    let connections = 0;
    client.on('message', (channel: string, message: string) => {
      if (channel === FAVORITES_CHANNEL) handlers.onMessage(message);
    });
    // ioredis se vuelve a suscribir solo al reconectar; aquí solo se avisa de que pudo perderse algo.
    client.on('ready', () => {
      connections++;
      if (connections > 1) handlers.onReconnect();
    });
    client.on('error', (error: Error) => handlers.onError(error));
    await client.subscribe(FAVORITES_CHANNEL);
  }

  async stop(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    if (!client) return;
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
  }
}

/** Dependencias de {@link FavoritesWatcher}. */
export interface FavoritesWatcherDeps {
  subscription: FavoritesSubscription;
  tracking: Pick<TrackingService, 'recalculate'>;
  logger: JobLogger;
  isStopping: () => boolean;
  /** Ventana de agrupación; 2 s por defecto. */
  coalesceMs?: number;
  /** Periodo del recálculo de respaldo; 5 min por defecto. */
  refreshMs?: number;
}

/**
 * Mantiene el seguimiento al día sin reiniciar el worker:
 *
 * - escucha `SUBSCRIBE favorites` (la API publica un {@link FavoritesEvent} tras cada cambio) y
 *   agrupa los avisos que llegan en ~2 s en un solo recálculo;
 * - si Redis se cae y vuelve, recalcula una vez, por si se perdió algún aviso;
 * - recalcula cada 5 minutos desde la BD como respaldo.
 */
export class FavoritesWatcher {
  private readonly coalescer: Coalescer;
  private refreshTimer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: FavoritesWatcherDeps) {
    this.coalescer = new Coalescer(
      (reasons) => this.recalculate(reasons),
      deps.coalesceMs ?? FAVORITES_COALESCE_MS,
      (error) => deps.logger.warn(`No se pudo recalcular el seguimiento: ${describeError(error)}`),
    );
  }

  async start(): Promise<void> {
    const logConnectionError = throttle(
      (error: unknown) =>
        this.deps.logger.warn(`Error en la suscripción a favoritos: ${describeError(error)}`),
      30_000,
    );
    await this.deps.subscription.start({
      onMessage: (raw) => this.onMessage(raw),
      onReconnect: () => {
        this.deps.logger.log(
          'Suscripción a favoritos restablecida: se recalcula por si se perdió un aviso',
        );
        this.coalescer.trigger('reconexión');
      },
      onError: logConnectionError,
    });
    this.refreshTimer = setInterval(
      () => this.coalescer.trigger('periódico'),
      this.deps.refreshMs ?? FAVORITES_REFRESH_MS,
    );
  }

  async stop(): Promise<void> {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = undefined;
    await this.deps.subscription.stop();
    await this.coalescer.close();
  }

  private onMessage(raw: string): void {
    const event = parseFavoritesEvent(raw);
    if (!event) {
      this.deps.logger.warn('Aviso de favoritos con un formato no válido: se ignora');
      return;
    }
    // Reordenar no cambia qué símbolos se siguen.
    if (event.action === 'reordered') return;
    this.coalescer.trigger(`favorito ${event.action === 'added' ? 'añadido' : 'quitado'}`);
  }

  private async recalculate(reasons: string[]): Promise<void> {
    if (this.deps.isStopping()) return;
    const unique = [...new Set(reasons)];
    await this.deps.tracking.recalculate(
      `${unique.join(', ')}${reasons.length > 1 ? ` (${reasons.length} avisos)` : ''}`,
    );
  }
}

/** Interpreta un mensaje del canal de favoritos; `undefined` si no es un {@link FavoritesEvent} válido. */
export function parseFavoritesEvent(raw: string): FavoritesEvent | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { action, symbol, at } = value as Record<string, unknown>;
    if (action !== 'added' && action !== 'removed' && action !== 'reordered') return undefined;
    if (symbol !== undefined && typeof symbol !== 'string') return undefined;
    if (typeof at !== 'string') return undefined;
    return { action, ...(symbol !== undefined ? { symbol } : {}), at };
  } catch {
    return undefined;
  }
}

/** Servicio de Nest: arranca el {@link FavoritesWatcher} con una conexión dedicada a Redis. */
@Injectable()
export class FavoritesWatcherService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private watcher: FavoritesWatcher | undefined;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(STOP_SIGNAL) private readonly stop: StopSignal,
    private readonly tracking: TrackingService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const logger = new Logger('Favoritos');
    this.watcher = new FavoritesWatcher({
      subscription: new RedisFavoritesSubscription(this.config.redisUrl),
      tracking: this.tracking,
      logger,
      isStopping: () => this.stop.requested,
    });
    // No se espera a Redis: si está caído, la suscripción se completa cuando vuelva.
    this.watcher.start().catch((error: unknown) => {
      logger.warn(
        `No se pudo suscribir a favoritos (${redactUrl(this.config.redisUrl)}): ${describeError(error)}`,
      );
    });
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.watcher?.stop();
  }
}
