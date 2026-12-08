import {
  MAX_TRANSACTION_NOTE,
  TRANSACTION_TYPES,
  isValidSymbol,
  normalizeSymbol,
  type TransactionType,
} from '@invertir/shared';

import { MIN_TRANSACTION_DATE, isIsoDate } from '../common/dates';
import {
  MONEY_SHAPE,
  QUANTITY_SHAPE,
  RATE_SHAPE,
  describeShape,
  isDecimalText,
  isZeroDecimalText,
  type DecimalShape,
} from '../common/decimal-text';
import { readNote } from '../common/note';
import { fail, isPlainObject, ok, type ParseResult } from '../common/parse-result';

/** Mayor `splitFrom` o `splitTo` que se admite (un split real nunca se acerca). */
export const MAX_SPLIT_FACTOR = 1_000_000;

/**
 * Una operación ya validada y limpia, lista para guardar. Los campos que su tipo no usa son `null`
 * (y `fee` es `"0"` en los splits).
 */
export interface TransactionData {
  /** Símbolo canónico del instrumento. */
  symbol: string;
  type: TransactionType;
  /** Fecha, `YYYY-MM-DD`. */
  date: string;
  /** Texto decimal (compra y venta). */
  quantity: string | null;
  /** Texto decimal (compra y venta). */
  price: string | null;
  /** Texto decimal (dividendo). */
  amount: string | null;
  /** Texto decimal; `"0"` si no se indicó. */
  fee: string;
  splitFrom: number | null;
  splitTo: number | null;
  /** Texto decimal, o `null` si es automático. */
  fxRate: string | null;
  /** Nota recortada, o `null` si está vacía o no se indicó. */
  note: string | null;
}

/** Campos que admite cada tipo, además de `type`, `symbol`, `date` y `note`. */
const FIELDS_BY_TYPE: Record<TransactionType, readonly string[]> = {
  buy: ['quantity', 'price', 'fee', 'fxRate'],
  sell: ['quantity', 'price', 'fee', 'fxRate'],
  dividend: ['amount', 'fee', 'fxRate'],
  split: ['splitFrom', 'splitTo'],
};

const COMMON_FIELDS = ['type', 'symbol', 'date', 'note'] as const;

/** Cómo se llama cada tipo en los mensajes ("no es válido para una compra"). */
const TYPE_LABELS: Record<TransactionType, string> = {
  buy: 'una compra',
  sell: 'una venta',
  dividend: 'un dividendo',
  split: 'un split',
};

const SYMBOL_ERROR =
  'symbol es obligatorio y debe ser un símbolo válido: de 1 a 20 caracteres (letras, números, ".", "/" y "-"), por ejemplo AAPL, BRK.B o CSPX.L';

const DECIMAL_RULES = 'un texto decimal sin signo, espacios ni notación científica';

/** Texto del error de un campo decimal: qué se espera y hasta dónde llega. */
function decimalError(
  field: string,
  kind: 'positive' | 'nonNegative',
  shape: DecimalShape,
): string {
  const range = kind === 'positive' ? 'mayor que cero' : 'de cero o más';
  return `${field} debe ser ${DECIMAL_RULES}, ${range}, con ${describeShape(shape)} (por ejemplo "10.5")`;
}

/**
 * Lee un campo decimal obligatorio u opcional. Devuelve el texto, `undefined` si falta y no es
 * obligatorio, o `null` si es inválido (y añade el error).
 */
function readDecimal(
  body: Record<string, unknown>,
  field: string,
  options: { shape: DecimalShape; kind: 'positive' | 'nonNegative'; required: boolean },
  errors: string[],
): string | undefined | null {
  const value = body[field];
  if (value === undefined) {
    if (options.required) {
      errors.push(decimalError(`${field} es obligatorio y`, options.kind, options.shape));
      return null;
    }
    return undefined;
  }
  if (
    !isDecimalText(value, options.shape) ||
    (options.kind === 'positive' && isZeroDecimalText(value))
  ) {
    errors.push(decimalError(field, options.kind, options.shape));
    return null;
  }
  return value;
}

/** Lee un entero de un split: obligatorio, entre 1 y {@link MAX_SPLIT_FACTOR}. */
function readSplitFactor(
  body: Record<string, unknown>,
  field: 'splitFrom' | 'splitTo',
  errors: string[],
): number | null {
  const value = body[field];
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_SPLIT_FACTOR
  ) {
    errors.push(
      `${field} es obligatorio y debe ser un número entero entre 1 y ${MAX_SPLIT_FACTOR}`,
    );
    return null;
  }
  return value;
}

/** Valida `date`: fecha real, desde 1970 y no posterior a `today`. */
function readDate(body: Record<string, unknown>, today: string, errors: string[]): string | null {
  const value = body['date'];
  if (!isIsoDate(value)) {
    errors.push('date es obligatorio y debe ser una fecha real con formato AAAA-MM-DD');
    return null;
  }
  if (value < MIN_TRANSACTION_DATE) {
    errors.push(`date no puede ser anterior a ${MIN_TRANSACTION_DATE}`);
    return null;
  }
  if (value > today) {
    errors.push(`date no puede ser futura (hoy es ${today})`);
    return null;
  }
  return value;
}

/**
 * Valida el cuerpo de `POST` y `PUT /portfolio/transactions`: una unión discriminada por `type` en la
 * que cada tipo admite SOLO sus campos (los demás se rechazan, aunque sean válidos en otro tipo).
 *
 * @param body Cuerpo recibido, sin confiar en nada.
 * @param today "Hoy" del usuario (`YYYY-MM-DD`): ninguna operación puede ser posterior.
 */
export function parseTransactionInput(body: unknown, today: string): ParseResult<TransactionData> {
  if (!isPlainObject(body)) {
    return fail(['El cuerpo debe ser un objeto JSON con la operación']);
  }
  const type = body['type'];
  if (!(TRANSACTION_TYPES as readonly unknown[]).includes(type)) {
    return fail([`type es obligatorio y debe ser uno de: ${TRANSACTION_TYPES.join(', ')}`]);
  }
  const kind = type as TransactionType;

  const errors: string[] = [];
  const allowed = new Set<string>([...COMMON_FIELDS, ...FIELDS_BY_TYPE[kind]]);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      errors.push(`El campo "${key}" no es válido para ${TYPE_LABELS[kind]}`);
    }
  }

  const symbol = typeof body['symbol'] === 'string' ? normalizeSymbol(body['symbol']) : null;
  if (symbol === null || !isValidSymbol(symbol)) errors.push(SYMBOL_ERROR);
  const date = readDate(body, today, errors);
  const note = readNote(body['note'], MAX_TRANSACTION_NOTE, errors);

  let quantity: string | null = null;
  let price: string | null = null;
  let amount: string | null = null;
  let fee = '0';
  let fxRate: string | null = null;
  let splitFrom: number | null = null;
  let splitTo: number | null = null;

  if (kind === 'split') {
    splitFrom = readSplitFactor(body, 'splitFrom', errors);
    splitTo = readSplitFactor(body, 'splitTo', errors);
    if (splitFrom !== null && splitTo !== null && splitFrom === splitTo) {
      errors.push('splitTo debe ser distinto de splitFrom');
    }
  } else {
    if (kind === 'dividend') {
      amount =
        readDecimal(
          body,
          'amount',
          { shape: MONEY_SHAPE, kind: 'positive', required: true },
          errors,
        ) ?? null;
    } else {
      quantity =
        readDecimal(
          body,
          'quantity',
          { shape: QUANTITY_SHAPE, kind: 'positive', required: true },
          errors,
        ) ?? null;
      price =
        readDecimal(
          body,
          'price',
          { shape: MONEY_SHAPE, kind: 'nonNegative', required: true },
          errors,
        ) ?? null;
    }
    fee =
      readDecimal(
        body,
        'fee',
        { shape: MONEY_SHAPE, kind: 'nonNegative', required: false },
        errors,
      ) ?? '0';
    fxRate =
      readDecimal(
        body,
        'fxRate',
        { shape: RATE_SHAPE, kind: 'positive', required: false },
        errors,
      ) ?? null;
  }

  if (errors.length > 0 || symbol === null || date === null) return fail(errors);
  return ok({
    symbol,
    type: kind,
    date,
    quantity,
    price,
    amount,
    fee,
    splitFrom,
    splitTo,
    fxRate,
    note: note ?? null,
  });
}
