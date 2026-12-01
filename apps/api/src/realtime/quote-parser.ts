import { isValidSymbol, type Quote } from '@invertir/shared';

const NUMERIC_FIELDS = [
  'price',
  'change',
  'changePercent',
  'volume',
  'previousClose',
  'dayHigh',
  'dayLow',
] as const;

/**
 * Valida la forma de un `Quote` recibido de Redis y devuelve una copia limpia (solo los campos de
 * `Quote`), o `null` si no es válido: el símbolo debe ser canónico, los siete números finitos y
 * `updatedAt` una fecha ISO 8601 que se pueda interpretar.
 */
export function parseQuote(value: unknown): Quote | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;

  if (!isValidSymbol(record.symbol)) return null;
  if (typeof record.updatedAt !== 'string' || Number.isNaN(Date.parse(record.updatedAt))) {
    return null;
  }
  const numbers: Record<string, number> = {};
  for (const field of NUMERIC_FIELDS) {
    const number = record[field];
    if (typeof number !== 'number' || !Number.isFinite(number)) return null;
    numbers[field] = number;
  }

  return {
    symbol: record.symbol,
    price: numbers.price as number,
    change: numbers.change as number,
    changePercent: numbers.changePercent as number,
    volume: numbers.volume as number,
    previousClose: numbers.previousClose as number,
    dayHigh: numbers.dayHigh as number,
    dayLow: numbers.dayLow as number,
    updatedAt: record.updatedAt,
  };
}

/** Interpreta el JSON de un mensaje o una clave de Redis como un `Quote`; `null` si no es válido. */
export function parseQuoteJson(text: string): Quote | null {
  try {
    return parseQuote(JSON.parse(text));
  } catch {
    return null;
  }
}
