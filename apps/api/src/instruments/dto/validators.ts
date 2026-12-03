import { isValidSymbol } from '@invertir/shared';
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

/**
 * Valida que el valor sea una lista de símbolos YA normalizados y válidos (`isValidSymbol`) de como
 * mucho `max` elementos. Da un solo mensaje, según la causa: no es una lista, es demasiado larga o
 * un elemento no es un símbolo válido (con su posición).
 */
export function IsSymbolList(
  max: number,
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isSymbolList',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      constraints: [max],
      validator: {
        validate: (value: unknown) =>
          Array.isArray(value) && value.length <= max && value.every((item) => isValidSymbol(item)),
        defaultMessage: (args: ValidationArguments) => {
          const { value } = args;
          if (!Array.isArray(value)) {
            return `${args.property} debe ser una lista de símbolos, por ejemplo ["AAPL", "MSFT"]`;
          }
          if (value.length > max) {
            return `${args.property} admite como máximo ${max} símbolos`;
          }
          const index = value.findIndex((item) => !isValidSymbol(item));
          return `El símbolo número ${index + 1} de ${args.property} no es válido: usa de 1 a 20 caracteres (letras, números, ".", "/" y "-"), por ejemplo AAPL, BRK.B o CSPX.L`;
        },
      },
    });
  };
}
