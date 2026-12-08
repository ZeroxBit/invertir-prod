import type { FavoritesEvent, TrackingEvent } from '@invertir/shared';
import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Coalescer } from '../common/coalescer';
import { redactUrl } from '../common/redact';
import { throttle } from '../common/throttle';
import type { WorkerConfig } from '../config/env.schema';
import { REDIS_CHANNELS, STOP_SIGNAL, WORKER_CONFIG } from '../constants';
import { describeError } from '../jobs/errors';
import type { StopSignal } from '../jobs/stop-signal';
import type { JobLogger } from '../jobs/types';
import { RedisChannelSubscription, type ChannelSubscription } from '../redis/channel-subscription';
import type { RedisChannels } from '../redis/redis-options';
import { TrackingService } from './tracking.service';

/** Ventana en la que se agrupan los avisos (alternar varias estrellas seguidas, editar varias alertas). */
export const TRACKING_COALESCE_MS = 2000;
/** Cada cuánto se recalcula desde la BD aunque no llegue ningún aviso (por si se perdió uno). */
export const TRACKING_REFRESH_MS = 5 * 60 * 1000;

/**
 * Un canal de Redis que avisa de que cambió algo que afecta a lo que hay que seguir. Todos los
 * canales alimentan el mismo agrupador y el mismo recálculo.
 */
export interface WatchedChannel {
  /** Cómo se llama en el log (`favoritos`, `seguimiento`). */
  label: string;
  subscription: ChannelSubscription;
  /**
   * Interpreta un mensaje en bruto: devuelve el motivo del recálculo, `null` si es un aviso válido que
   * no cambia lo que se sigue, o `undefined` si el mensaje no es válido.
   */
  reasonOf(raw: string): string | null | undefined;
}

/** Canal `favorites`: la API avisa tras añadir, quitar o reordenar favoritos. */
export function favoritesChannel(subscription: ChannelSubscription): WatchedChannel {
  return {
    label: 'favoritos',
    subscription,
    reasonOf: (raw) => {
      const event = parseFavoritesEvent(raw);
      if (!event) return undefined;
      // Reordenar no cambia qué símbolos se siguen.
      if (event.action === 'reordered') return null;
      return `favorito ${event.action === 'added' ? 'añadido' : 'quitado'}`;
    },
  };
}

/** Canal `tracking`: la API avisa tras cambiar las operaciones del portafolio o las alertas. */
export function trackingChannel(subscription: ChannelSubscription): WatchedChannel {
  return {
    label: 'seguimiento',
    subscription,
    reasonOf: (raw) => {
      const event = parseTrackingEvent(raw);
      if (!event) return undefined;
      return event.reason === 'portfolio' ? 'operaciones del portafolio' : 'alertas';
    },
  };
}

/** Dependencias de {@link TrackingWatcher}. */
export interface TrackingWatcherDeps {
  channels: readonly WatchedChannel[];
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
 * - escucha los canales de Redis (`favorites` y `tracking`: la API publica un aviso tras cada cambio)
 *   y agrupa los avisos que llegan en ~2 s, de cualquier canal, en un solo recálculo;
 * - si Redis se cae y vuelve, recalcula una vez, por si se perdió algún aviso;
 * - recalcula cada 5 minutos desde la BD como respaldo.
 */
export class TrackingWatcher {
  private readonly coalescer: Coalescer;
  private refreshTimer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: TrackingWatcherDeps) {
    this.coalescer = new Coalescer(
      (reasons) => this.recalculate(reasons),
      deps.coalesceMs ?? TRACKING_COALESCE_MS,
      (error) => deps.logger.warn(`No se pudo recalcular el seguimiento: ${describeError(error)}`),
    );
  }

  /**
   * Suscribe todos los canales. Si alguno no se puede suscribir lanza el primer error, pero los demás
   * quedan suscritos y el recálculo periódico de respaldo ya está en marcha.
   */
  async start(): Promise<void> {
    this.refreshTimer = setInterval(
      () => this.coalescer.trigger('periódico'),
      this.deps.refreshMs ?? TRACKING_REFRESH_MS,
    );
    const results = await Promise.allSettled(
      this.deps.channels.map((channel) => this.subscribe(channel)),
    );
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  async stop(): Promise<void> {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    this.refreshTimer = undefined;
    await Promise.allSettled(this.deps.channels.map((channel) => channel.subscription.stop()));
    await this.coalescer.close();
  }

  private subscribe(channel: WatchedChannel): Promise<void> {
    const { logger } = this.deps;
    const logConnectionError = throttle(
      (error: unknown) =>
        logger.warn(`Error en la suscripción a ${channel.label}: ${describeError(error)}`),
      30_000,
    );
    return channel.subscription.start({
      onMessage: (raw) => this.onMessage(channel, raw),
      onReconnect: () => {
        logger.log(
          `Suscripción a ${channel.label} restablecida: se recalcula por si se perdió un aviso`,
        );
        this.coalescer.trigger('reconexión');
      },
      onError: logConnectionError,
    });
  }

  private onMessage(channel: WatchedChannel, raw: string): void {
    const reason = channel.reasonOf(raw);
    if (reason === undefined) {
      this.deps.logger.warn(`Aviso de ${channel.label} con un formato no válido: se ignora`);
      return;
    }
    if (reason !== null) this.coalescer.trigger(reason);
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

/** Interpreta un mensaje del canal `tracking`; `undefined` si no es un {@link TrackingEvent} válido. */
export function parseTrackingEvent(raw: string): TrackingEvent | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { reason, at } = value as Record<string, unknown>;
    if (reason !== 'portfolio' && reason !== 'alerts') return undefined;
    if (typeof at !== 'string') return undefined;
    return { reason, at };
  } catch {
    return undefined;
  }
}

/**
 * Servicio de Nest: arranca el {@link TrackingWatcher} con una conexión dedicada a Redis por canal
 * (`favorites` y `tracking`).
 */
@Injectable()
export class TrackingWatcherService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private watcher: TrackingWatcher | undefined;

  constructor(
    @Inject(WORKER_CONFIG) private readonly config: WorkerConfig,
    @Inject(STOP_SIGNAL) private readonly stop: StopSignal,
    @Inject(REDIS_CHANNELS) private readonly channels: RedisChannels,
    private readonly tracking: TrackingService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const logger = new Logger('Seguimiento');
    const { redisUrl } = this.config;
    this.watcher = new TrackingWatcher({
      channels: [
        favoritesChannel(
          new RedisChannelSubscription(redisUrl, this.channels.favorites, 'worker-favorites'),
        ),
        trackingChannel(
          new RedisChannelSubscription(redisUrl, this.channels.tracking, 'worker-tracking'),
        ),
      ],
      tracking: this.tracking,
      logger,
      isStopping: () => this.stop.requested,
    });
    // No se espera a Redis: si está caído, la suscripción se completa cuando vuelva.
    this.watcher.start().catch((error: unknown) => {
      logger.warn(
        `No se pudo suscribir a los avisos de seguimiento (${redactUrl(redisUrl)}): ${describeError(error)}`,
      );
    });
  }

  async beforeApplicationShutdown(): Promise<void> {
    await this.watcher?.stop();
  }
}
