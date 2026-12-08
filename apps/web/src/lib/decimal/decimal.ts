/**
 * Decimales exactos para los formularios (operaciones del portafolio y alertas), sin coma flotante.
 *
 * Lo que escribe el usuario viaja a la API como TEXTO (`"10.5"`): aquí se lee lo que se teclea
 * (con coma o con punto), se detecta lo ambiguo y se normaliza a texto canónico (`\d+(\.\d+)?`).
 * Para el total que se muestra al escribir hay una aritmética mínima con `bigint`.
 */

// ---------------------------------------------------------------------------------------------
// Lectura de lo que escribe el usuario
// ---------------------------------------------------------------------------------------------

/** Por qué un texto no es un número válido. */
export type DecimalErrorCode =
  'empty' | 'invalid' | 'negative' | 'ambiguous' | 'too-many-decimals' | 'too-large';

export interface DecimalLimits {
  /** Máximo de cifras enteras (las de la columna de la BD). */
  maxIntegerDigits: number;
  /** Máximo de decimales. */
  maxDecimals: number;
}

export type DecimalParseResult =
  | {
      ok: true;
      /** Texto canónico: sin separadores de miles, con punto decimal, sin ceros de más. */
      value: string;
    }
  | { ok: false; code: DecimalErrorCode; message: string };

const fail = (code: DecimalErrorCode, message: string): DecimalParseResult => ({
  ok: false,
  code,
  message,
});

const GROUP_RE = /^\d{1,3}$/;

/** `1.234.567` o `1,234,567`: un grupo de 1 a 3 cifras y el resto de 3 en 3. */
function isGrouped(parts: readonly string[]): boolean {
  const [first, ...rest] = parts;
  if (first === undefined || !GROUP_RE.test(first) || first.length > 3) return false;
  if (first.startsWith('0')) return false;
  return rest.length > 0 && rest.every((part) => /^\d{3}$/.test(part));
}

/**
 * Lee un número escrito por una persona: acepta punto o coma como separador decimal y los
 * separadores de miles bien puestos (`1,234.50`, `1.234,50`), pero NUNCA adivina lo ambiguo.
 *
 * - `10.5`, `10,5`, `.5`, `,5` → decimales; el punto siempre es decimal (como en toda la web).
 * - `1,234` (una coma seguida de exactamente 3 cifras tras 1 a 3 cifras que no empiezan por 0) es
 *   ambiguo: puede ser 1234 o 1.234. Se rechaza y se pide escribirlo con punto o sin separador.
 * - `1,234.5` y `1.234,5` → 1234.5 (el último separador es el decimal; el otro agrupa de 3 en 3).
 * - `1,234,567` y `1.234.567` → entero con separadores de miles.
 * - Sin signo, sin notación científica, sin espacios dentro.
 *
 * El resultado es texto canónico (`"1234.5"`); los ceros decimales de más se quitan (`"10.50"` →
 * `"10.5"`).
 */
export function parseDecimalInput(raw: string, limits: DecimalLimits): DecimalParseResult {
  const text = raw.trim();
  if (text === '') return fail('empty', 'Escribe un número');
  if (text.startsWith('-')) return fail('negative', 'No puede ser negativo');
  if (!/^[\d.,]+$/.test(text)) {
    return fail(
      'invalid',
      'Escribe solo números, con punto para los decimales (por ejemplo, 10.5)',
    );
  }
  if (!/\d/.test(text)) return fail('invalid', 'Escribe un número');

  const dots = (text.match(/\./g) ?? []).length;
  const commas = (text.match(/,/g) ?? []).length;
  let integer: string;
  let fraction = '';

  const badGrouping = fail(
    'invalid',
    'Los separadores de miles van de tres en tres cifras (por ejemplo, 1,234.5)',
  );

  if (dots > 0 && commas > 0) {
    // El último separador es el decimal; el otro, el de miles.
    const decimalChar = text.lastIndexOf('.') > text.lastIndexOf(',') ? '.' : ',';
    const groupChar = decimalChar === '.' ? ',' : '.';
    const decimalAt = text.lastIndexOf(decimalChar);
    const head = text.slice(0, decimalAt);
    fraction = text.slice(decimalAt + 1);
    if (head.includes(decimalChar) || fraction.includes(groupChar) || fraction === '') {
      return fail('invalid', 'No se entiende el número: usa un solo separador decimal');
    }
    const groups = head.split(groupChar);
    if (!isGrouped(groups)) return badGrouping;
    integer = groups.join('');
  } else if (dots > 0 || commas > 0) {
    const separator = dots > 0 ? '.' : ',';
    const count = dots > 0 ? dots : commas;
    const parts = text.split(separator);
    if (count === 1) {
      const [head = '', tail = ''] = parts;
      if (tail === '') return fail('invalid', `Falta un dígito después de «${separator}»`);
      if (separator === ',' && tail.length === 3 && /^[1-9]\d{0,2}$/.test(head)) {
        return fail(
          'ambiguous',
          `«${text}» es ambiguo: puede ser ${head}${tail} (con la coma como separador de miles) o ${head}.${tail} (con decimales). Escríbelo de una de esas dos formas.`,
        );
      }
      integer = head === '' ? '0' : head;
      fraction = tail;
    } else {
      // Varios separadores iguales: solo valen como separador de miles.
      if (!isGrouped(parts)) return badGrouping;
      integer = parts.join('');
    }
  } else {
    integer = text;
  }

  integer = integer.replace(/^0+(?=\d)/, '');
  fraction = fraction.replace(/0+$/, '');

  if (integer.length > limits.maxIntegerDigits) {
    return fail(
      'too-large',
      `Es demasiado grande (máximo ${limits.maxIntegerDigits} cifras enteras)`,
    );
  }
  if (fraction.length > limits.maxDecimals) {
    return fail(
      'too-many-decimals',
      `Máximo ${limits.maxDecimals} ${limits.maxDecimals === 1 ? 'decimal' : 'decimales'}`,
    );
  }
  return { ok: true, value: fraction === '' ? integer : `${integer}.${fraction}` };
}

/** `true` si el texto canónico (resultado de {@link parseDecimalInput}) vale cero. */
export function isZeroDecimal(canonical: string): boolean {
  return /^0(\.0+)?$/.test(canonical);
}

/**
 * Lee un entero positivo (los dos números de un split). Solo dígitos; `1,5` o `2.0` no valen.
 */
export function parsePositiveInteger(
  raw: string,
  max = 1_000_000,
): { ok: true; value: number } | { ok: false; message: string } {
  const text = raw.trim();
  if (text === '') return { ok: false, message: 'Escribe un número entero' };
  if (!/^\d+$/.test(text)) return { ok: false, message: 'Escribe un número entero, sin decimales' };
  const value = Number(text);
  if (value < 1) return { ok: false, message: 'Debe ser mayor que cero' };
  if (value > max)
    return { ok: false, message: `Es demasiado grande (máximo ${max.toLocaleString('es-MX')})` };
  return { ok: true, value };
}

// ---------------------------------------------------------------------------------------------
// Aritmética mínima con bigint (para el total de la operación)
// ---------------------------------------------------------------------------------------------

/** Un decimal exacto: `units / 10^scale`. */
export interface Dec {
  units: bigint;
  scale: number;
}

/** Lee un texto canónico (`\d+(\.\d+)?`) como {@link Dec}. */
export function decFromCanonical(text: string): Dec {
  const [integer = '0', fraction = ''] = text.split('.');
  return { units: BigInt(`${integer}${fraction}`), scale: fraction.length };
}

const pow10 = (exponent: number): bigint => 10n ** BigInt(exponent);

function align(a: Dec, b: Dec): [bigint, bigint, number] {
  const scale = Math.max(a.scale, b.scale);
  return [a.units * pow10(scale - a.scale), b.units * pow10(scale - b.scale), scale];
}

export const decMul = (a: Dec, b: Dec): Dec => ({
  units: a.units * b.units,
  scale: a.scale + b.scale,
});

export function decAdd(a: Dec, b: Dec): Dec {
  const [x, y, scale] = align(a, b);
  return { units: x + y, scale };
}

export function decSub(a: Dec, b: Dec): Dec {
  const [x, y, scale] = align(a, b);
  return { units: x - y, scale };
}

/** Redondea a `decimals` decimales (mitad hacia arriba, lejos de cero). */
export function decRound(value: Dec, decimals: number): Dec {
  if (value.scale <= decimals) return value;
  const divisor = pow10(value.scale - decimals);
  const negative = value.units < 0n;
  const abs = negative ? -value.units : value.units;
  let quotient = abs / divisor;
  if ((abs % divisor) * 2n >= divisor) quotient += 1n;
  return { units: negative ? -quotient : quotient, scale: decimals };
}

/**
 * Escribe un decimal en es-MX (`1,234.50`: coma de miles y punto decimal) con exactamente
 * `decimals` decimales, redondeando si hace falta.
 */
export function decFormat(value: Dec, decimals: number): string {
  const rounded = decRound(value, decimals);
  const negative = rounded.units < 0n;
  const digits = (negative ? -rounded.units : rounded.units)
    .toString()
    .padStart(rounded.scale + 1, '0');
  const integer = digits.slice(0, digits.length - rounded.scale);
  const fraction = digits.slice(digits.length - rounded.scale).padEnd(decimals, '0');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const isZero = /^0*$/.test(integer) && /^0*$/.test(fraction);
  return `${negative && !isZero ? '-' : ''}${grouped}${decimals > 0 ? `.${fraction}` : ''}`;
}

/**
 * Escribe un texto decimal con separadores de miles (`1234.5` → `1,234.5`), con tantos decimales
 * como tenga de verdad (sin los ceros de más que a veces manda la API: `10.5000` → `10.5`) y al
 * menos `minDecimals`.
 */
export function formatDecimalText(canonical: string, minDecimals = 0): string {
  const [integer = '0', fraction = ''] = canonical.split('.');
  const trimmed = fraction.replace(/0+$/, '');
  const value = decFromCanonical(trimmed === '' ? integer : `${integer}.${trimmed}`);
  return decFormat(value, Math.max(value.scale, minDecimals));
}

/**
 * Quita los ceros de más de un decimal que ya viene en texto: `"200.00000000"` es `"200"` y
 * `"10.50"` es `"10.5"`. Admite un signo `-`; lo que no sea un decimal en texto se devuelve igual
 * (sin espacios de los lados).
 */
export function trimDecimalText(text: string): string {
  const trimmed = text.trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return trimmed;
  const [integer = '0', fraction = ''] = trimmed.split('.');
  const clean = fraction.replace(/0+$/, '');
  return clean ? `${integer}.${clean}` : integer;
}
