import { Inject, Injectable, Logger } from '@nestjs/common';
import { FUNDAMENTALS_REQUEST_CHANNEL, type FundamentalsRequest } from '@invertir/shared';

import { REDIS_CHANNEL_NAME, REDIS_COMMANDS } from '../redis/redis.constants';
import type { ChannelName } from '../redis/redis.types';
import { WorkerRequestPublisher, type WorkerRequestRedis } from '../redis/worker-request-publisher';

/** Parte de ioredis que usan los fundamentales. */
export type FundamentalsRedis = WorkerRequestRedis;

/**
 * Avisa al worker de que hay que cargar los fundamentales de una acción (`PUBLISH
 * fundamentals-request`). La BD es la fuente de verdad (la solicitud ya está escrita en
 * `fundamentals_status`); Redis solo avisa para que el worker no tenga que esperar a su próximo
 * repaso. NUNCA lanza: con Redis caído o lento la petición sigue adelante y se registra un aviso
 * (con límite de frecuencia).
 */
@Injectable()
export class FundamentalsRedisService {
  private readonly publisher: WorkerRequestPublisher;

  constructor(
    @Inject(REDIS_COMMANDS) redis: FundamentalsRedis,
    @Inject(REDIS_CHANNEL_NAME) channelName: ChannelName,
  ) {
    this.publisher = new WorkerRequestPublisher(
      redis,
      channelName(FUNDAMENTALS_REQUEST_CHANNEL),
      new Logger('Fundamentales'),
      'No se pudo avisar al worker de una solicitud de fundamentales (la verá en su próximo repaso)',
    );
  }

  /** Publica la solicitud. Devuelve `true` si se publicó. */
  publishRequest(request: FundamentalsRequest): Promise<boolean> {
    return this.publisher.publish(request);
  }
}
