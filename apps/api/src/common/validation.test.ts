import type { ValidationError } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { flattenValidationErrors, validationExceptionFactory } from './validation';

function error(
  property: string,
  constraints?: Record<string, string>,
  children?: ValidationError[],
) {
  return { property, constraints, children } as ValidationError;
}

describe('flattenValidationErrors', () => {
  it('devuelve los mensajes de cada restricción', () => {
    expect(
      flattenValidationErrors([
        error('q', { length: 'q es obligatorio' }),
        error('limit', { a: 'primer mensaje', b: 'segundo mensaje' }),
      ]),
    ).toEqual(['q es obligatorio', 'primer mensaje', 'segundo mensaje']);
  });

  it('traduce al español el error de propiedad no permitida', () => {
    expect(
      flattenValidationErrors([
        error('foo', { whitelistValidation: 'property foo should not exist' }),
      ]),
    ).toEqual(['El parámetro "foo" no es válido para este endpoint']);
  });

  it('incluye los errores anidados y tolera los que no tienen restricciones', () => {
    expect(
      flattenValidationErrors([
        error('a', undefined, [error('b', { isString: 'b debe ser un texto' })]),
      ]),
    ).toEqual(['b debe ser un texto']);
  });
});

describe('validationExceptionFactory', () => {
  it('crea un 400 con la forma estándar de Nest', () => {
    const exception = validationExceptionFactory([error('q', { length: 'q es obligatorio' })]);

    expect(exception.getStatus()).toBe(400);
    expect(exception.getResponse()).toEqual({
      message: ['q es obligatorio'],
      error: 'Bad Request',
      statusCode: 400,
    });
  });
});
