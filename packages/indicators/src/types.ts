/** Entrada de los indicadores: un array de números, uno por vela. */
export type NumberArray = readonly number[];

/**
 * Salida de un indicador: misma longitud que la entrada, con `null` mientras no hay datos
 * suficientes (periodo de arranque) o donde la entrada no es válida.
 */
export type Series = (number | null)[];

/** Una vela OHLCV. Se aceptan objetos con más propiedades. */
export interface OhlcvCandle {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** Una vela sin volumen (entrada de los puntos pivote). */
export interface OhlcCandle {
  open: number;
  high: number;
  low: number;
  close: number;
}

/** Las series de una lista de velas, columna a columna. */
export interface OhlcvArrays {
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
}
