import {
  ALERT_SMA_PERIODS,
  type AlertCondition,
  type AlertDirection,
  type AlertKind,
  type AlertSmaPeriod,
} from '@invertir/shared';
import {
  parseDecimalInput,
  trimDecimalText,
  type DecimalLimits,
  type DecimalParseResult,
} from '@/lib/decimal';

/** Lo que el usuario rellena en el formulario de una alerta. */
export interface AlertFormValues {
  kind: AlertKind;
  direction: AlertDirection;
  /** Lo escrito en el campo del umbral, tal cual (no se usa en la media móvil). */
  thresholdText: string;
  /** Sesiones de la media (solo en la media móvil). */
  period: AlertSmaPeriod;
}

/** Valores de un formulario nuevo. */
export const DEFAULT_FORM_VALUES: AlertFormValues = {
  kind: 'price',
  direction: 'above',
  thresholdText: '',
  period: 50,
};

/** Nombre de cada tipo de alerta en el selector del formulario. */
export const ALERT_KIND_LABELS: Record<AlertKind, string> = {
  price: 'Precio',
  change_percent: 'Cambio % del día',
  rsi: 'RSI (14) diario',
  sma: 'Precio frente a su media móvil',
};

/** Límites del umbral: los que admite la API (hasta 12 cifras enteras y 8 decimales, como una cripto). */
export const THRESHOLD_LIMITS: DecimalLimits = { maxIntegerDigits: 12, maxDecimals: 8 };

/** Lee el umbral que escribió el usuario (texto canónico con punto decimal, sin signo). */
export function parseThreshold(text: string): DecimalParseResult {
  return parseDecimalInput(text, THRESHOLD_LIMITS);
}

/** Pista cuando el umbral es negativo o está fuera de rango: depende de lo que mide cada tipo. */
const BAD_THRESHOLD_MESSAGES: Record<'price' | 'change_percent' | 'rsi', string> = {
  price: 'El precio debe ser mayor que cero.',
  change_percent: 'Escribe un número positivo: para una caída, elige «Baja».',
  rsi: 'El RSI va de 0 a 100, sin incluir esos extremos.',
};

/** Resultado de armar la condición: la condición o el motivo (en español) por el que aún no se puede. */
export type BuiltCondition =
  | { ok: true; condition: AlertCondition }
  | { ok: false; reason: 'empty' | 'invalid' | 'ambiguous'; message: string };

/**
 * Arma la condición de la API con lo que escribió el usuario. El umbral viaja como TEXTO decimal.
 * En el cambio % el usuario escribe un número positivo y elige "sube" o "baja": el signo lo pone
 * esta función (`below` → `"-3"`).
 */
export function buildCondition(values: AlertFormValues): BuiltCondition {
  const { kind, direction, period } = values;
  if (kind === 'sma') return { ok: true, condition: { kind, direction, period } };

  const parsed = parseThreshold(values.thresholdText);
  if (!parsed.ok) {
    if (parsed.code === 'negative') {
      return { ok: false, reason: 'invalid', message: BAD_THRESHOLD_MESSAGES[kind] };
    }
    const reason = parsed.code === 'empty' || parsed.code === 'ambiguous' ? parsed.code : 'invalid';
    return { ok: false, reason, message: parsed.message };
  }
  const { value } = parsed;
  const amount = Number(value);

  switch (kind) {
    case 'price':
      if (amount <= 0) {
        return { ok: false, reason: 'invalid', message: BAD_THRESHOLD_MESSAGES.price };
      }
      return { ok: true, condition: { kind, direction, threshold: value } };
    case 'change_percent':
      if (amount === 0) {
        return { ok: false, reason: 'invalid', message: 'El cambio debe ser mayor que 0 %.' };
      }
      return {
        ok: true,
        condition: { kind, direction, threshold: direction === 'below' ? `-${value}` : value },
      };
    case 'rsi':
      if (amount <= 0 || amount >= 100) {
        return { ok: false, reason: 'invalid', message: BAD_THRESHOLD_MESSAGES.rsi };
      }
      return { ok: true, condition: { kind, direction, threshold: value } };
  }
}

/** Umbral cualquiera (válido para la API) con el que se pide solo el valor actual. */
const PROBE_THRESHOLDS = { price: '1', change_percent: '1', rsi: '50' } as const;

/**
 * Condición de relleno para pedir la vista previa cuando el umbral aún no está escrito: lo que
 * interesa es el VALOR ACTUAL (precio, % del día, RSI), no si se cumple. Se ignora lo demás de la
 * respuesta. En la media móvil no hace falta: su condición no lleva umbral.
 */
export function probeCondition(kind: Exclude<AlertKind, 'sma'>): AlertCondition {
  return { kind, direction: 'above', threshold: PROBE_THRESHOLDS[kind] };
}

/** Valores del formulario que corresponden a una condición ya guardada (para editarla). */
export function conditionToForm(condition: AlertCondition): AlertFormValues {
  if (condition.kind === 'sma') {
    return {
      ...DEFAULT_FORM_VALUES,
      kind: 'sma',
      direction: condition.direction,
      period: condition.period,
    };
  }
  const threshold = trimDecimalText(condition.threshold);
  return {
    ...DEFAULT_FORM_VALUES,
    kind: condition.kind,
    direction: condition.direction,
    // En el cambio % el usuario ve el número sin signo; la dirección lo lleva.
    thresholdText: condition.kind === 'change_percent' ? threshold.replace(/^-/, '') : threshold,
  };
}

/** Compara dos condiciones (el umbral por su valor, no por cómo está escrito). */
export function sameCondition(a: AlertCondition, b: AlertCondition): boolean {
  if (a.kind !== b.kind || a.direction !== b.direction) return false;
  if (a.kind === 'sma' && b.kind === 'sma') return a.period === b.period;
  if (a.kind === 'sma' || b.kind === 'sma') return false;
  return trimDecimalText(a.threshold) === trimDecimalText(b.threshold);
}

/**
 * Dirección que sugiere el valor actual para un umbral: si el valor está por debajo del umbral lo
 * normal es esperar a que lo pase por encima (`above`), y al revés. Solo para el precio y el RSI;
 * `null` si no hay sugerencia (otro tipo, sin valor actual o valor igual al umbral).
 */
export function suggestDirection(
  kind: AlertKind,
  current: number | null | undefined,
  threshold: number | null | undefined,
): AlertDirection | null {
  if (kind !== 'price' && kind !== 'rsi') return null;
  if (current == null || threshold == null) return null;
  if (!Number.isFinite(current) || !Number.isFinite(threshold)) return null;
  if (current < threshold) return 'above';
  if (current > threshold) return 'below';
  return null;
}

/** Periodos de la media móvil que se ofrecen (los de la API). */
export const SMA_PERIOD_OPTIONS: readonly AlertSmaPeriod[] = ALERT_SMA_PERIODS;
