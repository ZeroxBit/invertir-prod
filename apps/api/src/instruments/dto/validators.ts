import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import { Transform } from 'class-transformer';

import { parseIsoInstant } from '../iso-instant';

/**
 * Convierte a número un parámetro de consulta que sea un entero escrito en decimal (`"10"`).
 * Cualquier otra cosa (`"abc"`, `"1e3"`, `"0x10"`, `""`, un parámetro repetido) se deja tal cual
 * para que la validación posterior la rechace con su mensaje.
 */
export const ToInteger = (): PropertyDecorator =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^-?\d+$/.test(value.trim()) ? Number(value) : value,
  );

/** Valida que el valor sea un número entero entre `min` y `max` (ambos incluidos). */
export function IsIntegerInRange(
  min: number,
  max: number,
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isIntegerInRange',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      constraints: [min, max],
      validator: {
        validate: (value: unknown) =>
          typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} debe ser un número entero entre ${min} y ${max}`,
      },
    });
  };
}

/** Valida que el valor sea una fecha ISO 8601 válida (ver {@link parseIsoInstant}). */
export function IsIsoInstant(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isIsoInstant',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate: (value: unknown) => parseIsoInstant(value) !== null,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} debe ser una fecha ISO 8601 válida`,
      },
    });
  };
}

/**
 * Valida que la fecha ISO 8601 de la propiedad no sea anterior a la de otra propiedad del mismo
 * objeto (por ejemplo, `to` respecto a `from`). Si alguna de las dos no es una fecha válida, no
 * dice nada: ya lo avisa `IsIsoInstant` en esa propiedad.
 */
export function IsNotBefore(
  otherProperty: string,
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isNotBefore',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      constraints: [otherProperty],
      validator: {
        validate: (value: unknown, args: ValidationArguments) => {
          const [other] = args.constraints as [string];
          const current = parseIsoInstant(value);
          const reference = parseIsoInstant((args.object as Record<string, unknown>)[other]);
          return current === null || reference === null || current >= reference;
        },
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} no puede ser anterior a ${String(args.constraints[0])}`,
      },
    });
  };
}
