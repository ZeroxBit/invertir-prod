import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/**
 * Los parámetros de una URL tal como llegaron, como `URLSearchParams` (el mismo objeto que usa la
 * web con su URL). Respeta los parámetros REPETIDOS (`industria=A&industria=B`), que el filtro usa
 * para las listas y que un DTO con lista blanca no sabe expresar.
 *
 * @param url La URL de la petición (con o sin ruta), por ejemplo `/api/v1/screener?tipo=etf`.
 */
export function rawQueryOf(url: string): URLSearchParams {
  const start = url.indexOf('?');
  if (start === -1) return new URLSearchParams();
  const query = url.slice(start + 1);
  const hash = query.indexOf('#');
  return new URLSearchParams(hash === -1 ? query : query.slice(0, hash));
}

/** Parámetro de un manejador: la cadena de consulta cruda de la petición ({@link rawQueryOf}). */
export const RawQuery = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const request = context.switchToHttp().getRequest<Request>();
  return rawQueryOf(request.originalUrl);
});
