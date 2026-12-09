import { Inject, Injectable, Logger } from '@nestjs/common';
import type { WorkerHealth } from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { REDIS_COMMANDS } from '../redis/redis.constants';
import { isRedisReady } from '../redis/redis.types';
import {
  WORKER_HEARTBEAT_KEY,
  WORKER_HEARTBEAT_READ_TIMEOUT_MS,
  WORKER_UNKNOWN,
  classifyHeartbeat,
} from './worker-heartbeat';

/** Parte de ioredis que usa la lectura del latido. */
export interface WorkerHeartbeatRedis {
  readonly status: string;
  get(key: string): Promise<string | null>;
}

/** Cada cuánto como mucho se avisa de un fallo de Redis (`/health` se consulta a menudo). */
const WARN_INTERVAL_MS = 30_000;

/**
 * Estado del worker para `GET /health`, a partir de su latido en Redis (`worker:heartbeat`, ver
 * {@link classifyHeartbeat}). NUNCA lanza ni espera más de {@link WORKER_HEARTBEAT_READ_TIMEOUT_MS}:
 * si no se puede leer (Redis caído, con error o sin responder), es `unknown`.
 */
@Injectable()
export class WorkerHealthService {
  private readonly logger = new Logger('SaludWorker');
  private readonly warnRead = throttle((error: unknown) => {
    this.logger.warn(`No se pudo leer el latido del worker en Redis: ${describeError(error)}`);
  }, WARN_INTERVAL_MS);

  constructor(
    @Inject(REDIS_COMMANDS) private readonly redis: WorkerHeartbeatRedis,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async read(): Promise<WorkerHealth> {
    // Con la conexión caída o reconectando no hay nada que esperar: se responde al instante.
    if (!isRedisReady(this.redis)) return WORKER_UNKNOWN;

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), WORKER_HEARTBEAT_READ_TIMEOUT_MS);
    });
    try {
      const get = this.redis.get(WORKER_HEARTBEAT_KEY);
      // Si gana el límite de tiempo, la lectura puede rechazar más tarde: ya está gestionado.
      get.catch(() => undefined);
      const value = await Promise.race([get, timeout]);
      return value === 'timeout'
        ? WORKER_UNKNOWN
        : classifyHeartbeat(value, this.clock().getTime());
    } catch (error) {
      this.warnRead(error);
      return WORKER_UNKNOWN;
    } finally {
      clearTimeout(timer);
    }
  }
}
