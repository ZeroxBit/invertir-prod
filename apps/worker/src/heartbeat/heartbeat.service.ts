import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';

import {
  CLOCK,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_KEY,
  HEARTBEAT_TTL_SECONDS,
  REDIS_CLIENT,
} from '../constants';
import { describeError } from '../jobs/errors';

/** Parte de ioredis que usa el latido. */
export interface HeartbeatRedis {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
}

/**
 * Latido: escribe `worker:heartbeat` (hora ISO) en Redis cada 30 s con vida de 120 s. Si el worker
 * muere, la clave caduca a los 2 minutos y la API puede mostrar que el worker no está.
 */
@Injectable()
export class HeartbeatService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Latido');
  private timer: NodeJS.Timeout | undefined;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: HeartbeatRedis,
    @Inject(CLOCK) private readonly now: () => Date,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.beat();
    this.timer = setInterval(() => void this.beat(), HEARTBEAT_INTERVAL_MS);
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Escribe un latido. Nunca lanza: un fallo de Redis no debe tumbar el worker. */
  async beat(): Promise<void> {
    try {
      await this.redis.set(HEARTBEAT_KEY, this.now().toISOString(), 'EX', HEARTBEAT_TTL_SECONDS);
    } catch (error) {
      this.logger.warn(`No se pudo escribir el latido en Redis: ${describeError(error)}`);
    }
  }
}
