import { isFundamentalsError } from '@invertir/fundamentals';

import { redactSecrets } from '../common/redact';
import { describeError } from '../jobs/errors';

/**
 * Lo que comparten los módulos del worker que descargan de Finnhub (noticias y calendario de
 * resultados): cómo se cuenta un intento de BullMQ, qué errores merecen otro intento y cómo se
 * escribe un error en un log.
 */

/** Intento en curso de un job de BullMQ. */
export interface AttemptInfo {
  /** Número de intento, desde 1. */
  attempt: number;
  /** Intentos máximos del job. */
  attempts: number;
}

/**
 * ¿Merece la pena reintentar? Los errores de Finnhub dicen si son transitorios; cualquier otro (la
 * BD, un fallo inesperado) se trata como reintentable.
 */
export function isRetryable(error: unknown): boolean {
  return isFundamentalsError(error) ? error.retryable : true;
}

/**
 * Texto de un error apto para el log: el código y el mensaje, sin claves ni direcciones (una URL
 * puede llevar datos en la query y el texto de un error de la BD, el contenido de una fila).
 */
export function describeFinnhubError(error: unknown): string {
  const text = isFundamentalsError(error)
    ? `${error.code}: ${redactSecrets(error.message)}`
    : describeError(error);
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '(url)');
}
