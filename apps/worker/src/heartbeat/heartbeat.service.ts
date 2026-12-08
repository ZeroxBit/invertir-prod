import { WORKER_QUOTE_INTERVAL_KEY } from '@invertir/shared';
import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';

import {
  CLOCK,
  HEARTBEAT_CLEANUP_TIMEOUT_MS,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_KEY,
  HEARTBEAT_TTL_SECONDS,
  REDIS_CLIENT,
  TRACKING_STATE,
} from '../constants';
import { describeError } from '../jobs/errors';
import type { TrackingState } from '../tracking/tracking-state';

/** Parte de ioredis que usa el latido. */
export interface HeartbeatRedis {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
}

/**
 * Latido: escribe `worker:heartbeat` (hora ISO) en Redis cada 30 s con vida de 120 s. Si el worker
 * muere, la clave caduca a los 2 minutos y la API puede mostrar que el worker no está.
 *
 * Con cada latido renueva también `worker:quote-interval-seconds`, el intervalo vigente de sondeo
 * de cotizaciones (adaptativo), que la API lee para mostrar «Precios cada N min».
 *
 * En un apagado ordenado borra las dos claves (y deja de latir antes): un latido que sigue ahí hasta
 * caducar hace creer que el worker está en marcha (`market-data:reset` se niega a limpiar y la
 * pantalla lo da por vivo). La API tolera que falten: son las mismas ausencias que tras caducar.
 * Si el worker muere sin apagarse, las claves caducan a los 2 minutos como siempre.
 */
@Injectable()
export class HeartbeatService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Latido');
  private timer: NodeJS.Timeout | undefined;
  /** Latido en curso, para esperarlo antes de borrar y que no reescriba las claves después. */
  private pending: Promise<void> | undefined;
  /** `true` desde que empieza el apagado: ningún latido escribe ya. */
  private stopped = false;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: HeartbeatRedis,
    @Inject(CLOCK) private readonly now: () => Date,
    @Inject(TRACKING_STATE) private readonly tracking: Pick<TrackingState, 'quoteIntervalSeconds'>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.beat();
    this.timer = setInterval(() => void this.beat(), HEARTBEAT_INTERVAL_MS);
  }

  /**
   * Apagado ordenado: para el temporizador, espera al latido en curso y borra las claves. Nunca
   * lanza ni espera más de {@link HEARTBEAT_CLEANUP_TIMEOUT_MS} (con Redis caído, el apagado sigue).
   */
  async beforeApplicationShutdown(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;

    let timeout: NodeJS.Timeout | undefined;
    const expired = new Promise<'expired'>((resolve) => {
      timeout = setTimeout(() => resolve('expired'), HEARTBEAT_CLEANUP_TIMEOUT_MS);
    });
    try {
      const outcome = await Promise.race([this.removeKeys(), expired]);
      if (outcome === 'expired') {
        this.logger.warn(
          'No se pudo borrar el latido de Redis a tiempo: caducará solo en 2 minutos',
        );
      }
    } finally {
      clearTimeout(timeout);
    }
  }

  private async removeKeys(): Promise<'done'> {
    try {
      await this.pending;
      await this.redis.del(HEARTBEAT_KEY, WORKER_QUOTE_INTERVAL_KEY);
    } catch (error) {
      this.logger.warn(`No se pudo borrar el latido de Redis: ${describeError(error)}`);
    }
    return 'done';
  }

  /** Escribe un latido (ninguno tras el apagado). Nunca lanza: un fallo de Redis no debe tumbar el worker. */
  async beat(): Promise<void> {
    if (this.stopped) return;
    const run = this.write();
    this.pending = run;
    try {
      await run;
    } finally {
      if (this.pending === run) this.pending = undefined;
    }
  }

  private async write(): Promise<void> {
    try {
      await this.redis.set(HEARTBEAT_KEY, this.now().toISOString(), 'EX', HEARTBEAT_TTL_SECONDS);
      if (this.stopped) return;
      await this.redis.set(
        WORKER_QUOTE_INTERVAL_KEY,
        String(this.tracking.quoteIntervalSeconds),
        'EX',
        HEARTBEAT_TTL_SECONDS,
      );
    } catch (error) {
      this.logger.warn(`No se pudo escribir el latido en Redis: ${describeError(error)}`);
    }
  }
}
