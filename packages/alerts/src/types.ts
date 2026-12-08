/** Cierre de una vela diaria. */
export interface DailyClose {
  /** Fecha de la sesión, `YYYY-MM-DD`. */
  date: string;
  /** Precio de cierre. */
  close: number;
}

/**
 * Lo que se ve de una alerta en un momento dado.
 *
 * - `price`, `change_percent` y `rsi`: `value` es el precio, el cambio % del día (en puntos: `3.2` es
 *   un 3,2 %, igual que el umbral `"3"`) o el RSI; `reference` es `null` (se compara con el umbral).
 * - `sma`: `value` es el precio y `reference` el valor de la media.
 */
export interface AlertObservation {
  /** Valor observado de lo que mide la condición. */
  value: number;
  /** Valor con el que se compara si no es el umbral (la media, en `sma`); `null` si no aplica. */
  reference: number | null;
  /** `true` si la condición se cumple ahora. */
  met: boolean;
}

/** Lo que hace falta para observar una alerta. */
export interface ObserveInput {
  /** Último precio. */
  price: number;
  /** Cambio % del día en puntos (`3.2` es +3,2 %). */
  changePercent: number;
  /** Fecha de la sesión de la cotización (`YYYY-MM-DD`). */
  sessionDate: string;
  /**
   * Cierres diarios guardados, en orden ascendente de fecha (hacen falta {@link closesNeeded}). Solo
   * los usan las de RSI y media móvil; la cotización se añade como vela en curso (ver
   * {@link withCurrentSession}), de modo que da igual si ya la traen.
   */
  closes: readonly DailyClose[];
}

/** Estado de armado de una alerta: lo que se guarda en la BD (`armed` y `armed_after_session`). */
export interface AlertArming {
  /** `false` si la condición ya se cumplía al activarla: espera a que deje de cumplirse. */
  armed: boolean;
  /**
   * Solo `change_percent` sin armar: se rearma con una cotización de una sesión POSTERIOR a esta
   * fecha (`YYYY-MM-DD`). `null` en cualquier otro caso.
   */
  armedAfterSession: string | null;
}
