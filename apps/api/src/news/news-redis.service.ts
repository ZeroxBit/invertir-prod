import { Inject, Injectable, Logger } from '@nestjs/common';
import { NEWS_REQUEST_CHANNEL, type NewsRequest } from '@invertir/shared';

import { REDIS_CHANNEL_NAME, REDIS_COMMANDS } from '../redis/redis.constants';
import type { ChannelName } from '../redis/redis.types';
import { WorkerRequestPublisher, type WorkerRequestRedis } from '../redis/worker-request-publisher';

/**
 * Avisa al worker de que hay que descargar las noticias de un valor (`PUBLISH news-request`, con el
 * sufijo del índice de base de datos si no es la 0). La BD es la fuente de verdad (la solicitud ya
 * está escrita en `news_status`); Redis solo avisa. NUNCA lanza: con Redis caído o lento la petición
 * sigue adelante y se registra un aviso (con límite de frecuencia).
 */
@Injectable()
export class NewsRedisService {
  private readonly publisher: WorkerRequestPublisher;

  constructor(
    @Inject(REDIS_COMMANDS) redis: WorkerRequestRedis,
    @Inject(REDIS_CHANNEL_NAME) channelName: ChannelName,
  ) {
    this.publisher = new WorkerRequestPublisher(
      redis,
      channelName(NEWS_REQUEST_CHANNEL),
      new Logger('Noticias'),
      'No se pudo avisar al worker de una solicitud de noticias (las verá en su próximo repaso)',
    );
  }

  /** Publica la solicitud. Devuelve `true` si se publicó. */
  publishRequest(request: NewsRequest): Promise<boolean> {
    return this.publisher.publish(request);
  }
}
