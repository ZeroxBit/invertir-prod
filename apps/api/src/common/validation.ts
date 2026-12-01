import { BadRequestException, type ValidationError } from '@nestjs/common';

/**
 * Aplana los errores de `class-validator` en una lista de mensajes (la misma forma que produce
 * por defecto el `ValidationPipe` de Nest). Los parámetros que no existen en el DTO (el pipe
 * global usa `forbidNonWhitelisted`) se traducen al español: `class-validator` no permite
 * personalizar ese mensaje y sale en inglés.
 */
export function flattenValidationErrors(errors: readonly ValidationError[]): string[] {
  return errors.flatMap((error) => {
    const messages = Object.entries(error.constraints ?? {}).map(([name, message]) =>
      name === 'whitelistValidation'
        ? `El parámetro "${error.property}" no es válido para este endpoint`
        : message,
    );
    return [...messages, ...flattenValidationErrors(error.children ?? [])];
  });
}

/** `exceptionFactory` del `ValidationPipe` global: un 400 con la lista de mensajes en español. */
export function validationExceptionFactory(errors: ValidationError[]): BadRequestException {
  return new BadRequestException(flattenValidationErrors(errors));
}
