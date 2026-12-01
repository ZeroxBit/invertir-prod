import type { IncomingMessage } from 'node:http';

import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { ServerOptions } from 'socket.io';

/**
 * Tamaño máximo de un mensaje del cliente. Un `subscribe` con 50 símbolos de 20 caracteres no llega
 * a 2 KB: lo que pase de 16 KB no es legítimo y Socket.IO corta la conexión (por defecto admite 1 MB).
 */
export const MAX_MESSAGE_BYTES = 16 * 1024;

/**
 * ¿Se admite la conexión según su cabecera `Origin`? Los navegadores la envían siempre (también
 * en el WebSocket, que NO está sujeto a CORS: sin esta comprobación cualquier web podría abrir una
 * conexión con las cookies del usuario); los clientes que no son un navegador no la envían y se
 * admiten.
 */
export function isOriginAllowed(origin: string | undefined, allowedOrigin: string): boolean {
  return origin === undefined || origin === allowedOrigin;
}

/**
 * Adaptador de Socket.IO que comparte el puerto HTTP de la API y solo admite el origen de la web
 * (`CORS_ORIGIN`): responde a CORS solo a ese origen y rechaza las conexiones de cualquier otro.
 */
export class RealtimeIoAdapter extends IoAdapter {
  constructor(
    app: INestApplicationContext,
    private readonly corsOrigin: string,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): unknown {
    const allowedOrigin = this.corsOrigin;
    return super.createIOServer(port, {
      ...options,
      cors: { origin: allowedOrigin, credentials: true },
      maxHttpBufferSize: MAX_MESSAGE_BYTES,
      allowRequest: (
        request: IncomingMessage,
        callback: (error: string | null | undefined, success: boolean) => void,
      ) => {
        const origin = request.headers.origin;
        if (isOriginAllowed(origin, allowedOrigin)) {
          callback(null, true);
        } else {
          callback('Origen no permitido', false);
        }
      },
    });
  }
}
