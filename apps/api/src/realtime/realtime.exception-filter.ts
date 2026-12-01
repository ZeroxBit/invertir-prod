import { Catch, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { WS_EVENTS, type WsErrorPayload } from '@invertir/shared';
import type { Socket } from 'socket.io';

import { describeError } from '../common/redact';

/**
 * Filtro de excepciones de los mensajes WebSocket: un error inesperado se devuelve al cliente como
 * evento `error` (`WsErrorPayload`, en español), sin detalles internos, en lugar del evento
 * `exception` que emite Nest por defecto.
 */
@Catch()
export class RealtimeExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Realtime');

  catch(exception: unknown, host: ArgumentsHost): void {
    this.logger.error(`Error procesando un mensaje: ${describeError(exception)}`);
    const client = host.switchToWs().getClient<Socket>();
    const payload: WsErrorPayload = { message: 'No se pudo procesar el mensaje' };
    client.emit(WS_EVENTS.error, payload);
  }
}
