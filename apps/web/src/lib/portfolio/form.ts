import {
  MAX_TRANSACTION_NOTE,
  majorCurrency,
  type InstrumentSummary,
  type PortfolioTransaction,
  type TransactionInput,
  type TransactionType,
} from '@invertir/shared';
import {
  decAdd,
  decFromCanonical,
  decMul,
  decSub,
  isZeroDecimal,
  parseDecimalInput,
  parsePositiveInteger,
  type Dec,
  type DecimalLimits,
} from '@/lib/decimal';

/** Límites de cada campo numérico: los de las columnas de la BD. */
export const QUANTITY_LIMITS: DecimalLimits = { maxIntegerDigits: 14, maxDecimals: 10 };
export const MONEY_LIMITS: DecimalLimits = { maxIntegerDigits: 12, maxDecimals: 8 };
export const FX_RATE_LIMITS: DecimalLimits = { maxIntegerDigits: 10, maxDecimals: 10 };

/** Lo que hay escrito en el formulario (todo texto, tal como lo teclea la persona). */
export interface TransactionFormValues {
  type: TransactionType;
  instrument: InstrumentSummary | null;
  /** `YYYY-MM-DD`. */
  date: string;
  quantity: string;
  price: string;
  amount: string;
  fee: string;
  fxRate: string;
  splitFrom: string;
  splitTo: string;
  note: string;
}

/** Campos del formulario que pueden tener un error. */
export type FormField =
  | 'instrument'
  | 'date'
  | 'quantity'
  | 'price'
  | 'amount'
  | 'fee'
  | 'fxRate'
  | 'splitFrom'
  | 'splitTo'
  | 'note';

export type FormErrors = Partial<Record<FormField, string>>;

/** Fecha de hoy (`YYYY-MM-DD`) en la zona horaria del navegador, no en UTC. */
export function todayLocal(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/** `true` si el texto es una fecha `YYYY-MM-DD` que existe (no `2026-02-30`). */
export function isValidIsoDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Valores de un formulario nuevo: compra, de hoy y, si se da, con el instrumento puesto. */
export function emptyFormValues(
  options: { instrument?: InstrumentSummary | null; type?: TransactionType; today?: string } = {},
): TransactionFormValues {
  return {
    type: options.type ?? 'buy',
    instrument: options.instrument ?? null,
    date: options.today ?? todayLocal(),
    quantity: '',
    price: '',
    amount: '',
    fee: '',
    fxRate: '',
    splitFrom: '',
    splitTo: '',
    note: '',
  };
}

/** Texto decimal de la API tal como se enseña en un campo (sin ceros de más: `10.5000` → `10.5`). */
function fieldText(value: string | null): string {
  if (value === null) return '';
  const read = parseDecimalInput(value, { maxIntegerDigits: 40, maxDecimals: 40 });
  return read.ok ? read.value : value;
}

/** Valores del formulario para editar una operación que ya existe. */
export function valuesFromTransaction(transaction: PortfolioTransaction): TransactionFormValues {
  const fee = fieldText(transaction.fee);
  return {
    type: transaction.type,
    instrument: transaction.instrument,
    date: transaction.date,
    quantity: fieldText(transaction.quantity),
    price: fieldText(transaction.price),
    amount: fieldText(transaction.amount),
    fee: fee === '0' ? '' : fee,
    fxRate: fieldText(transaction.fxRate),
    splitFrom: transaction.splitFrom === null ? '' : String(transaction.splitFrom),
    splitTo: transaction.splitTo === null ? '' : String(transaction.splitTo),
    note: transaction.note ?? '',
  };
}

/** Si el instrumento cotiza en otra divisa que el dólar, hay un tipo de cambio que se puede fijar a mano. */
export function allowsFxRate(instrument: Pick<InstrumentSummary, 'currency'> | null): boolean {
  if (!instrument) return false;
  return majorCurrency(instrument.currency).currency !== 'USD';
}

/** `true` si el instrumento cotiza en peniques (`GBX`): los importes se escriben en peniques. */
export function isPenceCurrency(currency: string | null | undefined): boolean {
  return currency?.trim().toUpperCase() === 'GBX';
}

/** Libras que equivalen a unos peniques (100 GBX = 1 GBP): dividir entre 100 es exacto, solo cambia la escala. */
export function penceToPounds(pence: Dec): Dec {
  return { units: pence.units, scale: pence.scale + 2 };
}

/** Campos que usa cada tipo de operación (además de instrumento, fecha y nota). */
export const FIELDS_BY_TYPE: Readonly<Record<TransactionType, readonly FormField[]>> = {
  buy: ['quantity', 'price', 'fee', 'fxRate'],
  sell: ['quantity', 'price', 'fee', 'fxRate'],
  dividend: ['amount', 'fee', 'fxRate'],
  split: ['splitFrom', 'splitTo'],
};

export type BuildResult = { ok: true; input: TransactionInput } | { ok: false; errors: FormErrors };

/**
 * Valida el formulario y arma el cuerpo para la API. Los importes se leen como TEXTO decimal
 * (nunca pasan por `number`). Devuelve todos los errores a la vez, uno por campo.
 *
 * @param today Fecha de hoy (`YYYY-MM-DD`): no se admiten fechas futuras.
 */
export function buildTransactionInput(values: TransactionFormValues, today: string): BuildResult {
  const errors: FormErrors = {};
  const { type, instrument } = values;

  if (!instrument) errors.instrument = 'Elige el instrumento';

  const date = values.date.trim();
  if (date === '') errors.date = 'Escribe la fecha';
  else if (!isValidIsoDate(date)) errors.date = 'La fecha no es válida';
  else if (date > today) errors.date = 'No puede ser una fecha futura';

  const note = values.note.trim();
  if (note.length > MAX_TRANSACTION_NOTE) {
    errors.note = `La nota admite hasta ${MAX_TRANSACTION_NOTE} caracteres`;
  }

  /** Lee un campo decimal; `required` pide valor y `positive` que sea mayor que cero. */
  const decimal = (
    field: 'quantity' | 'price' | 'amount' | 'fee' | 'fxRate',
    limits: DecimalLimits,
    { required, positive }: { required: boolean; positive: boolean },
  ): string | undefined => {
    const raw = values[field];
    if (raw.trim() === '') {
      if (required) errors[field] = 'Escribe un número';
      return undefined;
    }
    const read = parseDecimalInput(raw, limits);
    if (!read.ok) {
      errors[field] = read.message;
      return undefined;
    }
    if (positive && isZeroDecimal(read.value)) {
      errors[field] = 'Debe ser mayor que cero';
      return undefined;
    }
    return read.value;
  };

  const base = { symbol: instrument?.symbol ?? '', date, ...(note ? { note } : {}) };
  let input: TransactionInput | null = null;

  if (type === 'buy' || type === 'sell') {
    const quantity = decimal('quantity', QUANTITY_LIMITS, { required: true, positive: true });
    const price = decimal('price', MONEY_LIMITS, { required: true, positive: false });
    const fee = decimal('fee', MONEY_LIMITS, { required: false, positive: false });
    const fxRate = allowsFxRate(instrument)
      ? decimal('fxRate', FX_RATE_LIMITS, { required: false, positive: true })
      : undefined;
    if (quantity !== undefined && price !== undefined) {
      input = {
        ...base,
        type,
        quantity,
        price,
        ...(fee !== undefined ? { fee } : {}),
        ...(fxRate !== undefined ? { fxRate } : {}),
      };
    }
  } else if (type === 'dividend') {
    const amount = decimal('amount', MONEY_LIMITS, { required: true, positive: true });
    const fee = decimal('fee', MONEY_LIMITS, { required: false, positive: false });
    const fxRate = allowsFxRate(instrument)
      ? decimal('fxRate', FX_RATE_LIMITS, { required: false, positive: true })
      : undefined;
    if (amount !== undefined) {
      input = {
        ...base,
        type,
        amount,
        ...(fee !== undefined ? { fee } : {}),
        ...(fxRate !== undefined ? { fxRate } : {}),
      };
    }
  } else {
    const from = parsePositiveInteger(values.splitFrom);
    const to = parsePositiveInteger(values.splitTo);
    if (!from.ok) errors.splitFrom = from.message;
    if (!to.ok) errors.splitTo = to.message;
    if (from.ok && to.ok) {
      if (from.value === to.value) errors.splitTo = 'Debe ser distinto del número de antes';
      else input = { ...base, type, splitFrom: from.value, splitTo: to.value };
    }
  }

  if (Object.keys(errors).length > 0 || input === null) return { ok: false, errors };
  return { ok: true, input };
}

/** Total de la operación que se muestra mientras se escribe. */
export interface TransactionTotal {
  /** Qué es el total: "Costo total (con comisión)", "Ingreso neto (sin comisión)"… */
  label: string;
  /** Importe exacto, en la divisa del instrumento. */
  amount: Dec;
}

/**
 * Total de la operación a partir de lo escrito, con decimales exactos: compra = cantidad × precio
 * + comisión (el costo); venta = cantidad × precio − comisión (lo que se recibe); dividendo =
 * importe − retención (lo neto). `null` si falta algo o no se entiende todavía (un split no tiene
 * total).
 */
export function transactionTotal(values: TransactionFormValues): TransactionTotal | null {
  const read = (raw: string, limits: DecimalLimits): Dec | null => {
    if (raw.trim() === '') return null;
    const parsed = parseDecimalInput(raw, limits);
    return parsed.ok ? decFromCanonical(parsed.value) : null;
  };
  // Una comisión escrita pero inválida impide calcular el total; vacía es cero.
  const typedFee = read(values.fee, MONEY_LIMITS);
  if (values.fee.trim() !== '' && typedFee === null) return null;
  const fee = typedFee ?? { units: 0n, scale: 0 };

  if (values.type === 'buy' || values.type === 'sell') {
    const quantity = read(values.quantity, QUANTITY_LIMITS);
    const price = read(values.price, MONEY_LIMITS);
    if (!quantity || !price) return null;
    const gross = decMul(quantity, price);
    return values.type === 'buy'
      ? { label: 'Costo total (con comisión)', amount: decAdd(gross, fee) }
      : { label: 'Ingreso neto (sin comisión)', amount: decSub(gross, fee) };
  }
  if (values.type === 'dividend') {
    const amount = read(values.amount, MONEY_LIMITS);
    if (!amount) return null;
    return { label: 'Dividendo neto (sin retención)', amount: decSub(amount, fee) };
  }
  return null;
}

/**
 * Ejemplo en palabras de un split "de N a M": cada N acciones pasan a ser M (`1 a 4` es una
 * división; `4 a 1`, una agrupación). Es solo un texto de ayuda, no interviene en los cálculos.
 */
export function describeSplit(from: number, to: number): string {
  const after = (10 * to) / from;
  const shown = Number.isInteger(after) ? String(after) : after.toFixed(2).replace(/\.?0+$/, '');
  const kind = to > from ? 'División' : 'Agrupación';
  return `${kind}: cada ${from} ${from === 1 ? 'acción' : 'acciones'} pasa${from === 1 ? '' : 'n'} a ser ${to}. Con 10 acciones tendrías ${shown}.`;
}
