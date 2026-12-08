import {
  ALERT_DIRECTIONS,
  ALERT_KINDS,
  ALERT_SMA_PERIODS,
  MAX_ALERT_NOTE,
  isValidSymbol,
  normalizeSymbol,
  type AlertCondition,
  type AlertDirection,
  type AlertKind,
  type AlertSmaPeriod,
} from '@invertir/shared';

import {
  MONEY_SHAPE,
  describeShape,
  isDecimalText,
  isZeroDecimalText,
} from '../common/decimal-text';
import { readNote } from '../common/note';
import { fail, isPlainObject, ok, type ParseResult } from '../common/parse-result';

/** Cómo se llama cada tipo de alerta en los mensajes ("no es válido para una alerta de precio"). */
const KIND_LABELS: Record<AlertKind, string> = {
  price: 'una alerta de precio',
  change_percent: 'una alerta de cambio % del día',
  rsi: 'una alerta de RSI',
  sma: 'una alerta de media móvil',
};

const SYMBOL_ERROR =
  'symbol es obligatorio y debe ser un símbolo válido: de 1 a 20 caracteres (letras, números, ".", "/" y "-"), por ejemplo AAPL, BRK.B o CSPX.L';

const CONDITION_SHAPE_ERROR =
  'condition es obligatorio y debe ser un objeto con kind, direction y threshold (o period en las de media móvil)';

/** Campos de la condición de cada tipo. */
const CONDITION_FIELDS: Record<AlertKind, readonly string[]> = {
  price: ['kind', 'direction', 'threshold'],
  change_percent: ['kind', 'direction', 'threshold'],
  rsi: ['kind', 'direction', 'threshold'],
  sma: ['kind', 'direction', 'period'],
};

/** Texto decimal con signo opcional (`"3"`, `"-3"`): el signo y el texto sin signo. */
function splitSign(text: string): { negative: boolean; unsigned: string } {
  return text.startsWith('-')
    ? { negative: true, unsigned: text.slice(1) }
    : { negative: false, unsigned: text };
}

/** Valida el umbral de una condición con umbral (`price`, `change_percent` o `rsi`). */
function readThreshold(
  condition: Record<string, unknown>,
  kind: Exclude<AlertKind, 'sma'>,
  direction: AlertDirection | null,
  errors: string[],
): string | null {
  const value = condition['threshold'];
  const field = 'condition.threshold';
  const limits = describeShape(MONEY_SHAPE);

  if (kind === 'change_percent') {
    const message = `${field} es obligatorio y debe ser un texto decimal con signo, con ${limits} (por ejemplo "3" o "-3"): mayor que cero con direction above y menor que cero con below`;
    if (typeof value !== 'string') {
      errors.push(message);
      return null;
    }
    const { negative, unsigned } = splitSign(value);
    if (!isDecimalText(unsigned, MONEY_SHAPE) || isZeroDecimalText(unsigned)) {
      errors.push(message);
      return null;
    }
    // Sin dirección válida ya hay otro error; no se añade uno más por el signo.
    if (direction !== null && negative !== (direction === 'below')) {
      errors.push(message);
      return null;
    }
    return value;
  }

  const range = kind === 'price' ? 'mayor que cero' : 'mayor que 0 y menor que 100 (exclusivos)';
  const message = `${field} es obligatorio y debe ser un texto decimal sin signo, espacios ni notación científica, ${range}, con ${limits} (por ejemplo "${kind === 'price' ? '200.5' : '30'}")`;
  if (!isDecimalText(value, MONEY_SHAPE) || isZeroDecimalText(value)) {
    errors.push(message);
    return null;
  }
  // Con 12 enteros y 8 decimales como máximo, la comparación con 100 es exacta en coma flotante.
  if (kind === 'rsi' && !(Number(value) < 100)) {
    errors.push(message);
    return null;
  }
  return value;
}

/**
 * Valida la condición de una alerta con los mismos límites que los CHECK de la BD:
 * - `price`: umbral mayor que cero;
 * - `change_percent`: umbral con signo (mayor que cero con `above`, menor que cero con `below`);
 * - `rsi`: umbral entre 0 y 100, exclusivos;
 * - `sma`: sin umbral y con `period` de 20, 50, 100 o 200.
 *
 * Cada tipo admite SOLO sus campos. Añade los errores a `errors` y devuelve `null` si hay alguno.
 */
export function parseCondition(value: unknown, errors: string[]): AlertCondition | null {
  if (!isPlainObject(value)) {
    errors.push(CONDITION_SHAPE_ERROR);
    return null;
  }
  const kind = value['kind'];
  if (!(ALERT_KINDS as readonly unknown[]).includes(kind)) {
    errors.push(`condition.kind es obligatorio y debe ser uno de: ${ALERT_KINDS.join(', ')}`);
    return null;
  }
  const alertKind = kind as AlertKind;

  const before = errors.length;
  const allowed = new Set(CONDITION_FIELDS[alertKind]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      errors.push(`El campo "condition.${key}" no es válido para ${KIND_LABELS[alertKind]}`);
    }
  }

  const rawDirection = value['direction'];
  const direction = (ALERT_DIRECTIONS as readonly unknown[]).includes(rawDirection)
    ? (rawDirection as AlertDirection)
    : null;
  if (direction === null) {
    errors.push(
      `condition.direction es obligatorio y debe ser uno de: ${ALERT_DIRECTIONS.join(', ')}`,
    );
  }

  let condition: AlertCondition | null = null;
  if (alertKind === 'sma') {
    const period = value['period'];
    if (!(ALERT_SMA_PERIODS as readonly unknown[]).includes(period)) {
      errors.push(
        `condition.period es obligatorio y debe ser uno de: ${ALERT_SMA_PERIODS.join(', ')} (sesiones)`,
      );
    } else if (direction !== null) {
      condition = { kind: 'sma', direction, period: period as AlertSmaPeriod };
    }
  } else {
    const threshold = readThreshold(value, alertKind, direction, errors);
    if (threshold !== null && direction !== null) {
      condition = { kind: alertKind, direction, threshold };
    }
  }
  return errors.length > before ? null : condition;
}

/** Una alerta nueva ya validada. */
export interface NewAlertData {
  /** Símbolo canónico del instrumento. */
  symbol: string;
  condition: AlertCondition;
  /** Nota recortada, o `null` si está vacía o no se indicó. */
  note: string | null;
}

/** Cambios ya validados de una alerta (al menos uno). */
export interface AlertChanges {
  status?: 'active' | 'paused';
  condition?: AlertCondition;
  /** `null` borra la nota. */
  note?: string | null;
}

/** Rechaza los campos que no están en `allowed`. */
function rejectUnknown(
  body: Record<string, unknown>,
  allowed: readonly string[],
  context: string,
  errors: string[],
): void {
  for (const key of Object.keys(body)) {
    if (!allowed.includes(key)) errors.push(`El campo "${key}" no es válido para ${context}`);
  }
}

/**
 * Valida el cuerpo de `POST /alerts` y de `POST /alerts/preview` (`CreateAlertPayload`): `symbol`,
 * `condition` y una `note` opcional.
 */
export function parseCreateAlert(body: unknown): ParseResult<NewAlertData> {
  if (!isPlainObject(body)) return fail(['El cuerpo debe ser un objeto JSON con la alerta']);
  const errors: string[] = [];
  rejectUnknown(body, ['symbol', 'condition', 'note'], 'crear una alerta', errors);

  const symbol = typeof body['symbol'] === 'string' ? normalizeSymbol(body['symbol']) : null;
  if (symbol === null || !isValidSymbol(symbol)) errors.push(SYMBOL_ERROR);
  const condition = parseCondition(body['condition'], errors);
  const note = readNote(body['note'], MAX_ALERT_NOTE, errors);

  if (errors.length > 0 || symbol === null || condition === null) return fail(errors);
  return ok({ symbol, condition, note: note ?? null });
}

/**
 * Valida el cuerpo de `PATCH /alerts/:id` (`UpdateAlertPayload`): al menos uno de `status`
 * (`active` o `paused`), `condition` y `note` (`null` la borra).
 */
export function parseUpdateAlert(body: unknown): ParseResult<AlertChanges> {
  if (!isPlainObject(body)) return fail(['El cuerpo debe ser un objeto JSON con los cambios']);
  const errors: string[] = [];
  rejectUnknown(body, ['status', 'condition', 'note'], 'actualizar una alerta', errors);
  const changes: AlertChanges = {};

  if (body['status'] !== undefined) {
    if (body['status'] === 'active' || body['status'] === 'paused') {
      changes.status = body['status'];
    } else {
      errors.push('status debe ser active o paused');
    }
  }
  if (body['condition'] !== undefined) {
    const condition = parseCondition(body['condition'], errors);
    if (condition !== null) changes.condition = condition;
  }
  if (body['note'] !== undefined) {
    if (body['note'] === null) {
      changes.note = null;
    } else {
      const note = readNote(body['note'], MAX_ALERT_NOTE, errors);
      if (note !== undefined) changes.note = note;
    }
  }

  const present = ['status', 'condition', 'note'].some((key) => body[key] !== undefined);
  if (!present && errors.length === 0) {
    errors.push('Indica al menos un campo para cambiar: status, condition o note');
  }
  return errors.length > 0 ? fail(errors) : ok(changes);
}
