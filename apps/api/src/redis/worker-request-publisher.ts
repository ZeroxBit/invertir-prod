import type { Logger } from '@nestjs/common';

import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { isRedisReady } from './redis.types';

/** Parte de ioredis que usa el aviso al worker. */
export interface WorkerRequestRedis {
  readonly status: string;
  publish(channel: string, message: string): Promise<number>;
}

/** Cada cuánto como mucho se avisa de un fallo de Redis. */
const WARN_INTERVAL_MS = 30_000;

/**
 * Avisa al worker (`PUBLISH canal`) de una solicitud de carga bajo demanda (fundamentales, noticias).
 * La BD es la fuente de verdad (la solicitud ya está escrita); Redis solo avisa para que el worker no
 * espere a su próximo repaso. NUNCA lanza: con Redis caído o lento la petición sigue adelante y solo se
 * registra un aviso (con límite de frecuencia).
 */
export class WorkerRequestPublisher {
  private readonly warn: (error: unknown) => void;

  /**
   * @param channel Nombre real del canal (ya con el sufijo del índice de base de datos).
   * @param failureMessage Frase del aviso del log cuando no se pudo publicar; lleva detrás el motivo.
   */
  constructor(
    private readonly redis: WorkerRequestRedis,
    private readonly channel: string,
    logger: Logger,
    failureMessage: string,
  ) {
    this.warn = throttle((error: unknown) => {
      logger.warn(`${failureMessage}: ${describeError(error)}`);
    }, WARN_INTERVAL_MS);
  }

  /** Publica `request` en JSON. Devuelve `true` si se publicó. */
  async publish(request: object): Promise<boolean> {
    // Con Redis caído no se espera: la conexión rechazaría el comando tras un reintento.
    if (!isRedisReady(this.redis)) {
      this.warn(new Error('la conexión con Redis no está lista'));
      return false;
    }
    try {
      await this.redis.publish(this.channel, JSON.stringify(request));
      return true;
    } catch (error) {
      this.warn(error);
      return false;
    }
  }
}
