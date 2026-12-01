import {
  Injectable,
  SetMetadata,
  UseInterceptors,
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { tap, type Observable } from 'rxjs';

const CACHE_CONTROL_METADATA = 'http:cache-control';

/**
 * Añade la cabecera `Cache-Control` a la respuesta del manejador, SOLO si este termina bien.
 *
 * `@Header` de Nest no sirve para esto: pone la cabecera antes de ejecutar el manejador, así que
 * también saldría en los errores 400 y 404 (y un `public, max-age=300` en un error es un error
 * cacheado por los navegadores y proxies).
 */
@Injectable()
export class CacheControlInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const value = this.reflector.get<string | undefined>(
      CACHE_CONTROL_METADATA,
      context.getHandler(),
    );
    if (value === undefined) {
      return next.handle();
    }
    const response = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      tap(() => {
        response.setHeader('Cache-Control', value);
      }),
    );
  }
}

/**
 * Decorador de manejador: fija `Cache-Control` en las respuestas correctas.
 *
 * @example
 * `@CacheControl('public, max-age=30')`
 */
export function CacheControl(value: string): MethodDecorator {
  return applyDecorators(
    SetMetadata(CACHE_CONTROL_METADATA, value),
    UseInterceptors(CacheControlInterceptor),
  );
}
