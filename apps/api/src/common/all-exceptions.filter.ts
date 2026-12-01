import {
  HttpException,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
  type ArgumentsHost,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';

import { describeError } from './redact';
import { throttle } from './throttle';

/**
 * Códigos de Prisma que significan que no hay base de datos a la que hablar:
 * P1001 (no se alcanza el servidor), P1002 (se agotó el tiempo al alcanzarlo), P1008 (se agotó el
 * tiempo de la operación), P1017 (el servidor cerró la conexión) y P2024 (se agotó el tiempo de
 * espera de una conexión del pool).
 */
const DATABASE_UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
]);

/** Cada cuánto como mucho se escribe en el log que la base de datos no está disponible. */
const DATABASE_LOG_INTERVAL_MS = 30_000;

/** Mensaje del 503 cuando la base de datos no responde. */
export const DATABASE_UNAVAILABLE_MESSAGE = 'La base de datos no está disponible';

/** Mensaje del 500 de los errores inesperados: no revela nada del interior. */
export const INTERNAL_ERROR_MESSAGE = 'Error interno del servidor';

/** ¿Es un error de conexión con la base de datos (y no un fallo de la consulta)? */
export function isDatabaseUnavailable(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientInitializationError ||
    (error instanceof Prisma.PrismaClientKnownRequestError &&
      DATABASE_UNAVAILABLE_CODES.has(error.code))
  );
}

/**
 * Un error de un middleware de Express (cuerpo mal formado, porcentaje mal codificado en una
 * ruta...) que ya trae un código HTTP de cliente (4xx). Nest ya los responde con ese código.
 */
function hasClientErrorStatus(error: unknown): boolean {
  const status = (error as { statusCode?: unknown; status?: unknown } | null)?.statusCode;
  const fallback = (error as { status?: unknown } | null)?.status;
  const code = typeof status === 'number' ? status : fallback;
  return typeof code === 'number' && code >= 400 && code < 500;
}

/**
 * Filtro de excepciones global de la API:
 *
 * - `HttpException` (los 400, 404... que lanza la propia API): sin cambios.
 * - Errores de conexión de Prisma: 503 `La base de datos no está disponible` (un aviso en el log,
 *   como mucho cada 30 s, sin traza).
 * - Cualquier otro error inesperado: 500 genérico, SIN detalles internos en la respuesta; el
 *   detalle y la traza van solo al log.
 */
export class AllExceptionsFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('Excepciones');
  private readonly warnDatabaseDown = throttle((error: unknown) => {
    this.logger.warn(`${DATABASE_UNAVAILABLE_MESSAGE}: ${describeError(error).split('\n').pop()}`);
  }, DATABASE_LOG_INTERVAL_MS);

  override catch(exception: unknown, host: ArgumentsHost): void {
    if (exception instanceof HttpException || hasClientErrorStatus(exception)) {
      super.catch(exception, host);
      return;
    }
    if (isDatabaseUnavailable(exception)) {
      this.warnDatabaseDown(exception);
      super.catch(new ServiceUnavailableException(DATABASE_UNAVAILABLE_MESSAGE), host);
      return;
    }
    this.logger.error(
      `Error inesperado: ${describeError(exception)}`,
      exception instanceof Error ? exception.stack : undefined,
    );
    super.catch(new InternalServerErrorException(INTERNAL_ERROR_MESSAGE), host);
  }
}
