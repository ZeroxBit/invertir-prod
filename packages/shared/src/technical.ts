import type { Timeframe } from './market';

/** Señales técnicas, de la más bajista a la más alcista. */
export const SIGNALS = ['strong_sell', 'sell', 'neutral', 'buy', 'strong_buy'] as const;

/** Señal técnica: venta fuerte, venta, neutral, compra o compra fuerte. */
export type Signal = (typeof SIGNALS)[number];

/** Texto en español de cada señal, para mostrarlo al usuario. */
export const SIGNAL_LABELS: Readonly<Record<Signal, string>> = {
  strong_sell: 'Venta fuerte',
  sell: 'Venta',
  neutral: 'Neutral',
  buy: 'Compra',
  strong_buy: 'Compra fuerte',
};

/**
 * Temporalidades del análisis técnico, de menor a mayor. Son las de `Timeframe` salvo `1m`, que no
 * tiene análisis. Los ETF irlandeses solo tienen `1d`, `1w` y `1M`.
 */
export const TECHNICAL_TIMEFRAMES = [
  '5m',
  '15m',
  '30m',
  '1h',
  '4h',
  '1d',
  '1w',
  '1M',
] as const satisfies readonly Timeframe[];

/** Temporalidad del análisis técnico. */
export type TechnicalTimeframe = (typeof TECHNICAL_TIMEFRAMES)[number];

/** Temporalidad que usa `GET /instruments/:symbol/technical` si no se indica `interval`. */
export const TECHNICAL_DEFAULT_TIMEFRAME: TechnicalTimeframe = '1d';

/** Número máximo de velas con las que se calcula el análisis técnico de una temporalidad. */
export const TECHNICAL_MAX_CANDLES = 300;

/** Recuento de señales y señal global de un grupo de indicadores. */
export interface SignalTally {
  /** Señal global del grupo, según la puntuación. */
  signal: Signal;
  /**
   * Puntuación entre -1 y 1: (compras − ventas) / señales válidas. Es 0 si no hay señales
   * válidas.
   */
  score: number;
  /** Número de indicadores que dan compra (o compra fuerte). */
  buy: number;
  /** Número de indicadores que dan venta (o venta fuerte). */
  sell: number;
  /** Número de indicadores que dan neutral. */
  neutral: number;
}

/** Lectura de una media móvil: su valor y la señal respecto al precio. */
export interface MovingAverageReading {
  /** Valor de la media, o `null` si no hay velas suficientes ("Sin datos"). */
  value: number | null;
  /** Compra si el precio está por encima de la media, venta si está por debajo; `null` sin datos. */
  signal: Signal | null;
}

/** Fila de la tabla de medias móviles: la simple y la exponencial de un mismo periodo. */
export interface MovingAverageRow {
  /** Periodo de las dos medias, en velas. */
  period: number;
  /** Media móvil simple (SMA). */
  simple: MovingAverageReading;
  /** Media móvil exponencial (EMA). */
  exponential: MovingAverageReading;
}

/** Fila de la tabla de osciladores. */
export interface OscillatorRow {
  /** Identificador estable del indicador (por ejemplo, `rsi` o `stoch_rsi`). */
  id: string;
  /** Nombre con sus parámetros (por ejemplo, "MACD(12,26,9)"). */
  name: string;
  /** Último valor del indicador, o `null` si no hay velas suficientes. */
  value: number | null;
  /** Señal del indicador; `null` si no hay datos o si el indicador no da señal (ATR). */
  signal: Signal | null;
  /** Nota para mostrar junto al valor (por ejemplo, "Sobrecompra" o "Volatilidad alta"). */
  note?: string;
}

/** Métodos de los puntos pivote, en el orden en que se muestran. */
export const PIVOT_METHOD_IDS = ['classic', 'fibonacci', 'camarilla', 'woodie', 'demark'] as const;

/** Método de cálculo de unos puntos pivote. */
export type PivotMethodId = (typeof PIVOT_METHOD_IDS)[number];

/** Nombre en español de cada método de pivotes. */
export const PIVOT_LABELS: Readonly<Record<PivotMethodId, string>> = {
  classic: 'Clásico',
  fibonacci: 'Fibonacci',
  camarilla: 'Camarilla',
  woodie: 'Woodie',
  demark: 'DeMark',
};

/** Fila de la tabla de puntos pivote. DeMark solo tiene `s1`, `pivot` y `r1`. */
export interface PivotRow {
  /** Método de cálculo. */
  method: PivotMethodId;
  /** Nombre en español del método (por ejemplo, "Clásico"). */
  label: string;
  /** Tercer soporte. */
  s3?: number;
  /** Segundo soporte. */
  s2?: number;
  /** Primer soporte. */
  s1: number;
  /** Punto pivote. */
  pivot: number;
  /** Primera resistencia. */
  r1: number;
  /** Segunda resistencia. */
  r2?: number;
  /** Tercera resistencia. */
  r3?: number;
}

/** Respuesta de `GET /instruments/:symbol/technical`: el análisis técnico de una temporalidad. */
export interface TechnicalAnalysis {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Temporalidad analizada. */
  interval: Timeframe;
  /** `false` si no hay velas con las que calcular; entonces las listas están vacías y `summary` es `null`. */
  available: boolean;
  /** Inicio de la última vela usada (ISO 8601), o `null` si no hay velas. */
  asOf: string | null;
  /** Precio de cierre de la última vela, o `null` si no hay velas. */
  price: number | null;
  /** Número de velas usadas en el cálculo. */
  candles: number;
  /** Resumen de señales de las medias móviles, de los osciladores y de ambos; `null` si no hay velas. */
  summary: {
    /** Medias móviles y osciladores juntos. */
    overall: SignalTally;
    /** Solo las medias móviles. */
    movingAverages: SignalTally;
    /** Solo los osciladores. */
    oscillators: SignalTally;
  } | null;
  /** Medias móviles de 5, 10, 20, 50, 100 y 200 periodos. */
  movingAverages: MovingAverageRow[];
  /** Osciladores e indicadores de tendencia y volatilidad. */
  oscillators: OscillatorRow[];
  /** Puntos pivote calculados con la última vela cerrada (la penúltima). */
  pivots: PivotRow[];
}

/** Resumen de una temporalidad dentro de {@link TechnicalSummaryResponse}. */
export interface TechnicalSummaryItem {
  /** Temporalidad. */
  interval: Timeframe;
  /** `false` si no hay velas o el instrumento no tiene esa temporalidad. */
  available: boolean;
  /** Señal global y recuento de la temporalidad, o `null` si no está disponible. */
  overall: SignalTally | null;
}

/** Respuesta de `GET /instruments/:symbol/technical/summary`: la señal global de cada temporalidad. */
export interface TechnicalSummaryResponse {
  /** Símbolo del instrumento. */
  symbol: string;
  /** Una entrada por temporalidad de {@link TECHNICAL_TIMEFRAMES}, en ese orden. */
  items: TechnicalSummaryItem[];
}
