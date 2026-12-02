/** Indicadores que se dibujan sobre el precio (comparten su escala). */
export const OVERLAY_KINDS = ['sma', 'ema', 'wma', 'bollinger', 'vwap', 'psar'] as const;

/** Indicadores que van en un panel propio, debajo del precio. */
export const PANEL_KINDS = [
  'rsi',
  'macd',
  'stochastic',
  'stochrsi',
  'atr',
  'adx',
  'cci',
  'williamsr',
  'roc',
  'obv',
  'uo',
  'bbp',
] as const;

/** Todos los indicadores del menú, en el orden en que se ofrecen. */
export const INDICATOR_KINDS = [...OVERLAY_KINDS, ...PANEL_KINDS] as const;

export type OverlayKind = (typeof OVERLAY_KINDS)[number];
export type PanelKind = (typeof PANEL_KINDS)[number];
export type IndicatorKind = (typeof INDICATOR_KINDS)[number];

/** Parámetros de un indicador: nombre → valor (por ejemplo, `{ period: 20 }`). */
export type IndicatorParams = Readonly<Record<string, number>>;

/**
 * Un indicador activo en el gráfico. Se pueden tener varios del mismo tipo (SMA 20 y SMA 50), por
 * eso cada uno lleva su `id`.
 */
export interface IndicatorInstance {
  /** Identificador único entre los activos (`sma-1`, `sma-2`…); estable al editar. */
  id: string;
  kind: IndicatorKind;
  params: IndicatorParams;
  /** Posición del color en la paleta de series (se conserva aunque se quiten otros). */
  slot: number;
}

/** Máximo de indicadores superpuestos al precio. */
export const MAX_OVERLAYS = 8;

/** Máximo de indicadores con panel propio. */
export const MAX_PANELS = 4;

/** Alto en píxeles que gana el gráfico por cada panel de indicador. */
export const PANEL_HEIGHT = 120;

export function isIndicatorKind(value: unknown): value is IndicatorKind {
  return typeof value === 'string' && (INDICATOR_KINDS as readonly string[]).includes(value);
}

export function isOverlayKind(kind: IndicatorKind): kind is OverlayKind {
  return (OVERLAY_KINDS as readonly string[]).includes(kind);
}
