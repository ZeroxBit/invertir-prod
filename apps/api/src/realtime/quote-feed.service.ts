import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { QUOTES_CHANNEL } from '@invertir/shared';

import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { REDIS_SUBSCRIBER } from '../redis/redis.constants';
import type { RedisSubscriber } from '../redis/redis.types';
import { parseQuoteJson } from './quote-parser';
import { RealtimeGateway } from './realtime.gateway';

/** Cada cuánto como mucho se avisa de mensajes descartados. */
const WARN_INTERVAL_MS = 10_000;

/**
 * Puente entre Redis y los clientes: se suscribe al canal `quotes` (por el que el worker publica
 * cada cotización) con una conexión DEDICADA y reenvía cada una a los clientes suscritos a su
 * símbolo.
 *
 * Los mensajes que no tienen la forma de un `Quote` se descartan con un aviso (limitado: si el
 * worker publicara basura en bucle, no se llenaría el log).
 */
@Injectable()
export class QuoteFeedService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Realtime');
  private discarded = 0;
  private shuttingDown = false;
  private readonly warnDiscarded = throttle(() => {
    this.logger.warn(
      `Se descartaron ${this.discarded} mensaje(s) del canal "${QUOTES_CHANNEL}" que no son una cotización válida`,
    );
    this.discarded = 0;
  }, WARN_INTERVAL_MS);

  constructor(
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: RedisSubscriber,
    private readonly gateway: RealtimeGateway,
  ) {}

  /**
   * Empieza a escuchar. NO espera a Redis: si está caído, el `SUBSCRIBE` queda en cola y se envía
   * cuando vuelva (y ioredis lo repite solo tras cada reconexión), así la API arranca igual.
   */
  onApplicationBootstrap(): void {
    this.subscriber.on('message', (channel, message) => {
      if (channel === QUOTES_CHANNEL) this.handleMessage(message);
    });
    this.subscriber.subscribe(QUOTES_CHANNEL).catch((error: unknown) => {
      // Al apagar, cerrar la conexión rechaza el SUBSCRIBE pendiente: no es un fallo.
      if (this.shuttingDown) return;
      this.logger.error(
        `No se pudo suscribir al canal "${QUOTES_CHANNEL}": ${describeError(error)}`,
      );
    });
  }

  /** Antes de que `RedisModule` cierre las conexiones: lo que falle a partir de ahora es esperado. */
  beforeApplicationShutdown(): void {
    this.shuttingDown = true;
  }

  /** Procesa un mensaje del canal: lo valida y lo difunde. Nunca lanza. */
  handleMessage(message: string): void {
    const quote = parseQuoteJson(message);
    if (quote === null) {
      this.discarded++;
      this.warnDiscarded();
      return;
    }
    try {
      this.gateway.broadcastQuote(quote);
    } catch (error) {
      this.logger.error(
        `No se pudo difundir la cotización de ${quote.symbol}: ${describeError(error)}`,
      );
    }
  }
}
