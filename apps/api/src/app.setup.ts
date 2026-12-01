import { RequestMethod, ValidationPipe, type INestApplication } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import helmet from 'helmet';

import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { validationExceptionFactory } from './common/validation';
import { RealtimeIoAdapter } from './realtime/realtime.adapter';

/** Prefijo global de la API. `GET /health` queda fuera para los sondeos de infraestructura. */
export const API_PREFIX = 'api/v1';

export interface AppSetupOptions {
  /** Único origen al que se permite CORS (la URL de la web). */
  corsOrigin: string;
}

/**
 * Pipe de validación global: rechaza los parámetros desconocidos, convierte los tipos y responde
 * con los mensajes de validación en español. Se exporta para que los tests de los DTO usen
 * exactamente la misma configuración que la API.
 */
export function createValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
    exceptionFactory: validationExceptionFactory,
  });
}

/**
 * Configuración HTTP y WebSocket común de la API. Se usa en `main.ts` y en los tests e2e, para que las
 * pruebas ejerciten exactamente la misma configuración que producción.
 */
export function configureApp(app: INestApplication, options: AppSetupOptions): void {
  app.use(helmet());
  app.enableCors({ origin: options.corsOrigin, credentials: true });
  app.setGlobalPrefix(API_PREFIX, {
    exclude: [{ path: 'health', method: RequestMethod.GET }],
  });
  app.useGlobalPipes(createValidationPipe());
  app.useGlobalFilters(new AllExceptionsFilter(app.get(HttpAdapterHost).httpAdapter));
  // WebSocket (Socket.IO) en el mismo puerto HTTP y con el mismo origen permitido que CORS.
  app.useWebSocketAdapter(new RealtimeIoAdapter(app, options.corsOrigin));
}
