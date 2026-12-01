import { BadRequestException, type Type } from '@nestjs/common';

import { createValidationPipe } from '../../app.setup';

/**
 * Pasa los parámetros de consulta por el MISMO `ValidationPipe` que usa la API y devuelve el DTO
 * resultante, o los mensajes del 400 si no son válidos.
 */
export async function validateQuery<T extends object>(
  metatype: Type<T>,
  query: Record<string, unknown>,
): Promise<{ ok: true; value: T } | { ok: false; messages: string[] }> {
  try {
    const value = (await createValidationPipe().transform(query, {
      type: 'query',
      metatype,
    })) as T;
    return { ok: true, value };
  } catch (error) {
    if (error instanceof BadRequestException) {
      const body = error.getResponse() as { message: string[] };
      return { ok: false, messages: body.message };
    }
    throw error;
  }
}
