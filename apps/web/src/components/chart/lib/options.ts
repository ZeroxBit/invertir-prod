import type { Timeframe } from '@invertir/shared';

/** Tipos de gráfico que ofrece el selector. */
export const CHART_TYPES = ['candles', 'bars', 'line', 'area', 'heikin-ashi'] as const;

/** Tipo de gráfico: velas, barras OHLC, línea, área o velas Heikin-Ashi (calculadas en el cliente). */
export type ChartType = (typeof CHART_TYPES)[number];

/** Texto de cada tipo de gráfico. */
export const CHART_TYPE_LABELS: Readonly<Record<ChartType, string>> = {
  candles: 'Velas',
  bars: 'Barras',
  line: 'Línea',
  area: 'Área',
  'heikin-ashi': 'Heikin-Ashi',
};

/** Comprueba si un valor desconocido es un {@link ChartType}. */
export function isChartType(value: unknown): value is ChartType {
  return typeof value === 'string' && (CHART_TYPES as readonly string[]).includes(value);
}

/** Los tipos que dibujan una vela por barra (sin ellos, la serie es una línea de cierres). */
export function isOhlcType(type: ChartType): boolean {
  return type === 'candles' || type === 'bars' || type === 'heikin-ashi';
}

/**
 * Texto corto de cada intervalo en los botones. `1m` es un minuto y `1M` un mes; la semana es `1S`
 * (como en español: "1 semana"), el resto sigue la notación habitual.
 */
export const INTERVAL_LABELS: Readonly<Record<Timeframe, string>> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1h',
  '4h': '4h',
  '1d': '1D',
  '1w': '1S',
  '1M': '1M',
};

/** Nombre completo de cada intervalo, para lectores de pantalla (`1m` y `1M` suenan igual). */
export const INTERVAL_NAMES: Readonly<Record<Timeframe, string>> = {
  '1m': '1 minuto',
  '5m': '5 minutos',
  '15m': '15 minutos',
  '30m': '30 minutos',
  '1h': '1 hora',
  '4h': '4 horas',
  '1d': '1 día',
  '1w': '1 semana',
  '1M': '1 mes',
};

/** Duración nominal de cada intervalo en segundos (el mes se toma de 30 días). */
export const INTERVAL_SECONDS: Readonly<Record<Timeframe, number>> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14_400,
  '1d': 86_400,
  '1w': 604_800,
  '1M': 2_592_000,
};
