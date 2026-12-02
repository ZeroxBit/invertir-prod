import { isIntraday, type Timeframe } from '@invertir/shared';
import { formatNumber, formatVolume } from '@/lib/format';
import { INTERVAL_SECONDS } from '../options';
import {
  isOverlayKind,
  type IndicatorInstance,
  type IndicatorKind,
  type IndicatorParams,
} from './types';

/** Un parámetro editable de un indicador. */
export interface ParamSpec {
  key: string;
  /** Nombre en la interfaz ("Periodo"). */
  label: string;
  default: number;
  min: number;
  max: number;
  /** Paso de los botones del campo numérico. */
  step: number;
  integer: boolean;
}

/** Cómo se escribe el valor de un indicador: como un precio, con 2 decimales o en volumen. */
export type ValueFormat = 'price' | 'fixed2' | 'volume';

export interface IndicatorDefinition {
  kind: IndicatorKind;
  /** Nombre corto: el del chip y el del menú ("SMA", "Estocástico"). */
  label: string;
  /** Qué es, en una línea (para el menú). */
  description: string;
  params: readonly ParamSpec[];
  /** Reglas entre parámetros (por ejemplo, rápida < lenta). Devuelve el campo y el mensaje. */
  crossCheck?: (params: IndicatorParams) => { key: string; message: string } | null;
  /** Posición (desde 0) de la primera vela con valor, según la tabla de `@invertir/indicators`. */
  firstValid: (params: IndicatorParams) => number;
  /** Velas EXTRA que necesita un indicador recursivo para parecerse al de otras plataformas. */
  settle: (params: IndicatorParams) => number;
  /** Líneas de referencia del panel (RSI: 30 y 70). */
  referenceLines: readonly number[];
  /** Rango fijo del eje del panel (RSI: 0 a 100), o `null` si se ajusta a los datos. */
  fixedRange: { min: number; max: number } | null;
  format: ValueFormat;
  /** Solo tiene sentido con velas intradía (VWAP). */
  intradayOnly?: boolean;
}

const period = (label = 'Periodo', min = 2, max = 400, def = 14): ParamSpec => ({
  key: 'period',
  label,
  default: def,
  min,
  max,
  step: 1,
  integer: true,
});

const int = (key: string, label: string, def: number, min: number, max: number): ParamSpec => ({
  key,
  label,
  default: def,
  min,
  max,
  step: 1,
  integer: true,
});

const p = (params: IndicatorParams, key: string): number => params[key] ?? 0;

/** Factor de convergencia de las medias exponenciales (el peso de la semilla cae a ~0,25 %). */
const EMA_SETTLE = 3;
/** Ídem para el suavizado de Wilder (RSI, ATR, ADX), que converge más despacio. */
const WILDER_SETTLE = 5;

export const DEFINITIONS: Readonly<Record<IndicatorKind, IndicatorDefinition>> = {
  sma: {
    kind: 'sma',
    label: 'SMA',
    description: 'Media móvil simple',
    params: [period('Periodo', 2, 400, 20)],
    firstValid: (x) => p(x, 'period') - 1,
    settle: () => 0,
    referenceLines: [],
    fixedRange: null,
    format: 'price',
  },
  ema: {
    kind: 'ema',
    label: 'EMA',
    description: 'Media móvil exponencial',
    params: [period('Periodo', 2, 400, 20)],
    firstValid: (x) => p(x, 'period') - 1,
    settle: (x) => EMA_SETTLE * p(x, 'period'),
    referenceLines: [],
    fixedRange: null,
    format: 'price',
  },
  wma: {
    kind: 'wma',
    label: 'WMA',
    description: 'Media móvil ponderada',
    params: [period('Periodo', 2, 400, 20)],
    firstValid: (x) => p(x, 'period') - 1,
    settle: () => 0,
    referenceLines: [],
    fixedRange: null,
    format: 'price',
  },
  bollinger: {
    kind: 'bollinger',
    label: 'Bollinger',
    description: 'Bandas de Bollinger',
    params: [
      period('Periodo', 2, 400, 20),
      {
        key: 'mult',
        label: 'Desviaciones',
        default: 2,
        min: 0.1,
        max: 10,
        step: 0.1,
        integer: false,
      },
    ],
    firstValid: (x) => p(x, 'period') - 1,
    settle: () => 0,
    referenceLines: [],
    fixedRange: null,
    format: 'price',
  },
  vwap: {
    kind: 'vwap',
    label: 'VWAP',
    description: 'Precio medio ponderado por volumen (por sesión)',
    params: [],
    firstValid: () => 0,
    settle: () => 0,
    referenceLines: [],
    fixedRange: null,
    format: 'price',
    intradayOnly: true,
  },
  psar: {
    kind: 'psar',
    label: 'Parabolic SAR',
    description: 'Puntos de parada y reversión',
    params: [
      {
        key: 'step',
        label: 'Paso',
        default: 0.02,
        min: 0.001,
        max: 0.5,
        step: 0.001,
        integer: false,
      },
      { key: 'max', label: 'Máximo', default: 0.2, min: 0.01, max: 1, step: 0.01, integer: false },
    ],
    crossCheck: (x) =>
      p(x, 'max') < p(x, 'step')
        ? { key: 'max', message: 'El máximo no puede ser menor que el paso' }
        : null,
    firstValid: () => 1,
    settle: () => 50,
    referenceLines: [],
    fixedRange: null,
    format: 'price',
  },
  rsi: {
    kind: 'rsi',
    label: 'RSI',
    description: 'Índice de fuerza relativa',
    params: [period('Periodo', 2, 200, 14)],
    firstValid: (x) => p(x, 'period'),
    settle: (x) => WILDER_SETTLE * p(x, 'period'),
    referenceLines: [30, 70],
    fixedRange: { min: 0, max: 100 },
    format: 'fixed2',
  },
  macd: {
    kind: 'macd',
    label: 'MACD',
    description: 'Convergencia/divergencia de medias móviles',
    params: [
      int('fast', 'Rápida', 12, 1, 200),
      int('slow', 'Lenta', 26, 2, 400),
      int('signal', 'Señal', 9, 1, 200),
    ],
    crossCheck: (x) =>
      p(x, 'fast') >= p(x, 'slow')
        ? { key: 'fast', message: 'La media rápida debe ser menor que la lenta' }
        : null,
    firstValid: (x) => Math.max(p(x, 'fast'), p(x, 'slow')) - 1 + p(x, 'signal') - 1,
    settle: (x) => EMA_SETTLE * Math.max(p(x, 'fast'), p(x, 'slow')),
    referenceLines: [],
    fixedRange: null,
    format: 'price',
  },
  stochastic: {
    kind: 'stochastic',
    label: 'Estocástico',
    description: 'Oscilador estocástico (%K y %D)',
    params: [
      int('kPeriod', 'Periodo %K', 14, 1, 200),
      int('kSmooth', 'Suavizado %K', 3, 1, 50),
      int('dSmooth', 'Suavizado %D', 3, 1, 50),
    ],
    firstValid: (x) => p(x, 'kPeriod') + p(x, 'kSmooth') - 2 + p(x, 'dSmooth') - 1,
    settle: () => 0,
    referenceLines: [20, 80],
    fixedRange: { min: 0, max: 100 },
    format: 'fixed2',
  },
  stochrsi: {
    kind: 'stochrsi',
    label: 'StochRSI',
    description: 'Estocástico aplicado al RSI',
    params: [
      int('rsiPeriod', 'Periodo RSI', 14, 2, 200),
      int('stochPeriod', 'Periodo estocástico', 14, 2, 200),
      int('kSmooth', 'Suavizado %K', 3, 1, 50),
      int('dSmooth', 'Suavizado %D', 3, 1, 50),
    ],
    firstValid: (x) =>
      p(x, 'rsiPeriod') + p(x, 'stochPeriod') + p(x, 'kSmooth') - 2 + p(x, 'dSmooth') - 1,
    settle: (x) => WILDER_SETTLE * p(x, 'rsiPeriod'),
    referenceLines: [20, 80],
    fixedRange: { min: 0, max: 100 },
    format: 'fixed2',
  },
  atr: {
    kind: 'atr',
    label: 'ATR',
    description: 'Rango verdadero medio',
    params: [period('Periodo', 1, 200, 14)],
    firstValid: (x) => p(x, 'period'),
    settle: (x) => WILDER_SETTLE * p(x, 'period'),
    referenceLines: [],
    fixedRange: null,
    format: 'price',
  },
  adx: {
    kind: 'adx',
    label: 'ADX',
    description: 'Índice direccional medio, con +DI y -DI',
    params: [period('Periodo', 2, 100, 14)],
    firstValid: (x) => 2 * p(x, 'period') - 1,
    settle: (x) => WILDER_SETTLE * p(x, 'period'),
    referenceLines: [],
    fixedRange: null,
    format: 'fixed2',
  },
  cci: {
    kind: 'cci',
    label: 'CCI',
    description: 'Índice del canal de materias primas',
    params: [period('Periodo', 2, 400, 14)],
    firstValid: (x) => p(x, 'period') - 1,
    settle: () => 0,
    referenceLines: [-100, 100],
    fixedRange: null,
    format: 'fixed2',
  },
  williamsr: {
    kind: 'williamsr',
    label: 'Williams %R',
    description: 'Oscilador Williams %R',
    params: [period('Periodo', 2, 200, 14)],
    firstValid: (x) => p(x, 'period') - 1,
    settle: () => 0,
    referenceLines: [-20, -80],
    fixedRange: { min: -100, max: 0 },
    format: 'fixed2',
  },
  roc: {
    kind: 'roc',
    label: 'ROC',
    description: 'Tasa de cambio (en porcentaje)',
    params: [period('Periodo', 1, 400, 10)],
    firstValid: (x) => p(x, 'period'),
    settle: () => 0,
    referenceLines: [0],
    fixedRange: null,
    format: 'fixed2',
  },
  obv: {
    kind: 'obv',
    label: 'OBV',
    description: 'Volumen en balance',
    params: [],
    firstValid: () => 0,
    settle: () => 0,
    referenceLines: [],
    fixedRange: null,
    format: 'volume',
  },
  uo: {
    kind: 'uo',
    label: 'Ultimate Oscillator',
    description: 'Oscilador final (tres periodos)',
    params: [
      int('p1', 'Periodo corto', 7, 1, 100),
      int('p2', 'Periodo medio', 14, 2, 200),
      int('p3', 'Periodo largo', 28, 3, 400),
    ],
    crossCheck: (x) =>
      !(p(x, 'p1') < p(x, 'p2') && p(x, 'p2') < p(x, 'p3'))
        ? { key: 'p1', message: 'Los periodos deben ir de menor a mayor (corto < medio < largo)' }
        : null,
    firstValid: (x) => Math.max(p(x, 'p1'), p(x, 'p2'), p(x, 'p3')),
    settle: () => 0,
    referenceLines: [30, 70],
    fixedRange: { min: 0, max: 100 },
    format: 'fixed2',
  },
  bbp: {
    kind: 'bbp',
    label: 'Bull/Bear Power',
    description: 'Fuerza de toros y osos (Elder Ray)',
    params: [period('Periodo', 2, 200, 13)],
    firstValid: (x) => p(x, 'period') - 1,
    settle: (x) => EMA_SETTLE * p(x, 'period'),
    referenceLines: [],
    fixedRange: null,
    format: 'price',
  },
};

/** Los parámetros por defecto de un indicador (los de `@invertir/indicators` y del plan). */
export function defaultParams(kind: IndicatorKind): IndicatorParams {
  return Object.fromEntries(DEFINITIONS[kind].params.map((spec) => [spec.key, spec.default]));
}

/** Texto de un parámetro en el nombre (`0.02`, `20`). */
const formatParam = (value: number): string => String(Number(value.toFixed(6)));

/** Nombre con parámetros, el del chip: "SMA 20", "MACD 12, 26, 9", "VWAP". */
export function indicatorName(instance: Pick<IndicatorInstance, 'kind' | 'params'>): string {
  const definition = DEFINITIONS[instance.kind];
  const values = definition.params.map((spec) =>
    formatParam(instance.params[spec.key] ?? spec.default),
  );
  return values.length > 0 ? `${definition.label} ${values.join(', ')}` : definition.label;
}

export type ParamValidation =
  { ok: true; params: IndicatorParams } | { ok: false; errors: Record<string, string> };

/**
 * Valida los parámetros de un indicador: cada uno debe ser un número finito, entero si lo pide y
 * dentro de su rango, y se aplican las reglas entre parámetros. Los parámetros desconocidos se
 * descartan. En caso de error devuelve un mensaje en español por campo.
 */
export function validateParams(
  kind: IndicatorKind,
  input: Readonly<Record<string, unknown>>,
): ParamValidation {
  const definition = DEFINITIONS[kind];
  const errors: Record<string, string> = {};
  const params: Record<string, number> = {};

  for (const spec of definition.params) {
    const value = input[spec.key];
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      errors[spec.key] = `${spec.label} debe ser un número`;
    } else if (spec.integer && !Number.isInteger(value)) {
      errors[spec.key] = `${spec.label} debe ser un número entero`;
    } else if (value < spec.min || value > spec.max) {
      errors[spec.key] = `${spec.label} debe estar entre ${spec.min} y ${spec.max}`;
    } else {
      // Quita los artefactos del coma flotante (0.1 + 0.2).
      params[spec.key] = Number(value.toFixed(6));
    }
  }

  if (Object.keys(errors).length === 0 && definition.crossCheck) {
    const problem = definition.crossCheck(params);
    if (problem) errors[problem.key] = problem.message;
  }
  return Object.keys(errors).length === 0 ? { ok: true, params } : { ok: false, errors };
}

/** Un indicador solo intradía (VWAP) no se calcula con velas diarias, semanales o mensuales. */
export function isApplicable(kind: IndicatorKind, interval: Timeframe): boolean {
  return !DEFINITIONS[kind].intradayOnly || isIntraday(interval);
}

/** ¿Va sobre el precio (true) o en un panel propio (false)? */
export const isOverlay = (kind: IndicatorKind): boolean => isOverlayKind(kind);

/**
 * Escribe el valor de un indicador según su tipo: con los decimales del precio (medias, MACD, ATR),
 * con 2 decimales (osciladores) o en volumen compacto (OBV). `null` es un guion.
 */
export function formatIndicatorValue(
  kind: IndicatorKind,
  value: number | null | undefined,
  priceDecimals: number,
): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  switch (DEFINITIONS[kind].format) {
    case 'volume':
      return formatVolume(value);
    case 'fixed2':
      return formatNumber(value, { decimals: 2 });
    default:
      return formatNumber(value, { decimals: priceDecimals });
  }
}

/** Velas por día de negociación que se piden de más para el VWAP (una jornada completa, 24 h). */
export function candlesPerDay(interval: Timeframe): number {
  return Math.ceil(86_400 / INTERVAL_SECONDS[interval]);
}
