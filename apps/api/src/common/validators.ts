import { isValidSymbol, normalizeSymbol } from '@invertir/shared';
import { Transform } from 'class-transformer';
import {
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';

import { MIN_TRANSACTION_DATE, isIsoDate } from './dates';

/** Normaliza (mayúsculas y sin espacios) un símbolo escrito en un parámetro de consulta. */
export const NormalizeSymbol = (): PropertyDecorator =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeSymbol(value) : value,
  );

/** Valida que el valor sea un símbolo ya normalizado y válido (`isValidSymbol`). */
export function IsSymbolParam(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isSymbolParam',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate: (value: unknown) => isValidSymbol(value),
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} no es válido: usa de 1 a 20 caracteres (letras, números, ".", "/" y "-"), por ejemplo AAPL, BRK.B o CSPX.L`,
      },
    });
  };
}

/**
 * Valida que el valor sea una fecha de calendario real `YYYY-MM-DD`, desde 1970. La usan los
 * parámetros de fecha de las consultas (operaciones del portafolio, calendario de resultados).
 */
export function IsCalendarDate(validationOptions?: ValidationOptions): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isCalendarDate',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate: (value: unknown) => isIsoDate(value) && value >= MIN_TRANSACTION_DATE,
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} debe ser una fecha real con formato AAAA-MM-DD, por ejemplo 2026-03-02`,
      },
    });
  };
}

/**
 * Valida que la fecha de la propiedad no sea anterior a la de otra propiedad del mismo objeto (por
 * ejemplo, `to` respecto a `from`). Si alguna no es una fecha válida no dice nada: ya lo avisa
 * `IsCalendarDate` en esa propiedad.
 */
export function IsNotBeforeDate(
  otherProperty: string,
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (target, propertyName) => {
    registerDecorator({
      name: 'isNotBeforeDate',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      constraints: [otherProperty],
      validator: {
        validate: (value: unknown, args: ValidationArguments) => {
          const [other] = args.constraints as [string];
          const reference = (args.object as Record<string, unknown>)[other];
          return !isIsoDate(value) || !isIsoDate(reference) || value >= reference;
        },
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} no puede ser anterior a ${String(args.constraints[0])}`,
      },
    });
  };
}
