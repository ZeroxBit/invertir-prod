import { Inject, Logger, UseFilters } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import {
  MAX_WS_SUBSCRIPTIONS,
  WS_EVENTS,
  WS_NAMESPACE,
  quoteCacheKey,
  quoteRoom,
  type NotificationItem,
  type Quote,
  type SubscribePayload,
  type WsErrorPayload,
} from '@invertir/shared';
import { Namespace, Socket } from 'socket.io';

import { describeError } from '../common/redact';
import { throttle } from '../common/throttle';
import { REDIS_COMMANDS } from '../redis/redis.constants';
import { isRedisReady, type RedisCommands } from '../redis/redis.types';
import { parseQuoteJson } from './quote-parser';
import { RealtimeExceptionFilter } from './realtime.exception-filter';
import { TOO_MANY_SUBSCRIPTIONS_MESSAGE, parseSymbolsPayload } from './subscribe-payload';

/** Prefijo de las salas de cotizaciones (ver `quoteRoom`). */
const QUOTE_ROOM_PREFIX = quoteRoom('');

/** Cada cuánto como mucho se avisa de que no se pudo leer el estado inicial de Redis. */
const WARN_INTERVAL_MS = 30_000;

/**
 * Respuesta (acuse) de `subscribe` y `unsubscribe`, para el cliente que pasa un callback: los
 * símbolos de ESE mensaje que quedaron suscritos o desuscritos, o `{ message }` si hubo un error
 * (que además se envía como evento `error`).
 */
export type RealtimeAck = SubscribePayload | WsErrorPayload;

/**
 * Gateway de tiempo real (Socket.IO, namespace `/realtime`, en el puerto HTTP de la API).
 *
 * - `subscribe`: valida los símbolos, une al cliente a `quoteRoom(símbolo)` y le envía AL INSTANTE
 *   la última cotización de Redis de cada símbolo (el estado inicial).
 * - `unsubscribe`: lo saca de las salas.
 * - Las cotizaciones nuevas las difunde {@link QuoteFeedService} con {@link broadcastQuote}.
 */
@UseFilters(RealtimeExceptionFilter)
@WebSocketGateway({ namespace: WS_NAMESPACE })
export class RealtimeGateway {
  @WebSocketServer()
  server!: Namespace;

  private readonly logger = new Logger('Realtime');
  private readonly warnInitialState = throttle((error: unknown) => {
    this.logger.warn(
      `No se pudo leer el estado inicial de las cotizaciones en Redis: ${describeError(error)}`,
    );
  }, WARN_INTERVAL_MS);

  constructor(@Inject(REDIS_COMMANDS) private readonly redis: RedisCommands) {}

  @SubscribeMessage(WS_EVENTS.subscribe)
  async subscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<RealtimeAck> {
    const parsed = parseSymbolsPayload(body);
    if (!parsed.ok) return this.reject(client, parsed.message);
    const { symbols } = parsed;

    const subscribed = subscribedSymbols(client);
    const added = symbols.filter((symbol) => !subscribed.has(symbol));
    if (subscribed.size + added.length > MAX_WS_SUBSCRIPTIONS) {
      return this.reject(client, TOO_MANY_SUBSCRIPTIONS_MESSAGE);
    }

    for (const symbol of added) {
      await client.join(quoteRoom(symbol));
    }
    await this.sendInitialState(client, symbols);
    return { symbols };
  }

  @SubscribeMessage(WS_EVENTS.unsubscribe)
  async unsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ): Promise<RealtimeAck> {
    const parsed = parseSymbolsPayload(body);
    if (!parsed.ok) return this.reject(client, parsed.message);

    for (const symbol of parsed.symbols) {
      await client.leave(quoteRoom(symbol));
    }
    return { symbols: parsed.symbols };
  }

  /** Envía una cotización a todos los clientes suscritos a su símbolo (y solo a ellos). */
  broadcastQuote(quote: Quote): void {
    this.server?.to(quoteRoom(quote.symbol)).emit(WS_EVENTS.quote, quote);
  }

  /** Envía un aviso de alerta a TODOS los clientes conectados (no hace falta suscribirse; no hay usuarios). */
  broadcastNotification(notification: NotificationItem): void {
    this.server?.emit(WS_EVENTS.notification, notification);
  }

  /** Envía a UN cliente la última cotización guardada en Redis de cada símbolo que la tenga. */
  private async sendInitialState(client: Socket, symbols: readonly string[]): Promise<void> {
    if (symbols.length === 0) return;
    // Con Redis caído no se espera: el cliente seguirá recibiendo las cotizaciones nuevas.
    if (!isRedisReady(this.redis)) {
      this.warnInitialState(new Error('la conexión con Redis no está lista'));
      return;
    }

    let values: Array<string | null>;
    try {
      values = await this.redis.mget(...symbols.map(quoteCacheKey));
    } catch (error) {
      this.warnInitialState(error);
      return;
    }

    for (const [index, value] of values.entries()) {
      if (value === null) continue;
      const quote = parseQuoteJson(value);
      if (quote === null) {
        this.logger.warn(`La cotización de ${symbols[index]} en Redis no es válida: se ignora`);
        continue;
      }
      client.emit(WS_EVENTS.quote, quote);
    }
  }

  /** Responde a un mensaje inválido con el evento `error` y como acuse. */
  private reject(client: Socket, message: string): WsErrorPayload {
    const payload: WsErrorPayload = { message };
    client.emit(WS_EVENTS.error, payload);
    return payload;
  }
}

/** Símbolos a los que está suscrito un cliente (sus salas `quote:<símbolo>`). */
function subscribedSymbols(client: Socket): Set<string> {
  const symbols = new Set<string>();
  for (const room of client.rooms) {
    if (room.startsWith(QUOTE_ROOM_PREFIX)) symbols.add(room.slice(QUOTE_ROOM_PREFIX.length));
  }
  return symbols;
}
