import type { InstrumentSummary, TransactionType } from '@invertir/shared';

/**
 * Una operación del libro de operaciones, tal como la lee el cálculo. Es lo que guarda la BD
 * (`transactions`) con los números como TEXTO DECIMAL y la fecha como `YYYY-MM-DD`.
 *
 * Qué campos lleva cada tipo:
 * - `buy` y `sell`: `quantity` y `price` (y `fee`, la comisión).
 * - `dividend`: `amount` (importe bruto) y `fee` (la retención).
 * - `split`: `splitFrom` y `splitTo`.
 */
export interface LedgerTransaction {
  /** Identificador de la operación; desempata las del mismo día y tipo. */
  id: number;
  /** Instrumento de la operación. */
  instrumentId: number;
  /** Tipo de operación. */
  type: TransactionType;
  /** Fecha de la operación, `YYYY-MM-DD`. */
  date: string;
  /** Unidades (compra y venta), texto decimal. */
  quantity: string | null;
  /** Precio por unidad en la divisa del instrumento (compra y venta), texto decimal. */
  price: string | null;
  /** Importe bruto del dividendo en la divisa del instrumento, texto decimal. */
  amount: string | null;
  /** Comisión o retención en la divisa del instrumento, texto decimal (`"0"` si no hubo). */
  fee: string;
  /** Acciones antes del split. */
  splitFrom: number | null;
  /** Acciones después del split. */
  splitTo: number | null;
  /** Dólares por 1 unidad de la divisa PRINCIPAL del instrumento escritos por el usuario, o `null` si es automático. */
  fxRate: string | null;
}

/** Un instrumento con operaciones, con lo que hace falta para enseñarlo y agruparlo. */
export interface LedgerInstrument {
  /** Identificador del instrumento (el de `LedgerTransaction.instrumentId`). */
  id: number;
  /** Datos para mostrarlo. La divisa de cotización es `summary.currency`. */
  summary: InstrumentSummary;
  /** Industria (para la distribución de las acciones), o `null` si no se conoce. */
  industry: string | null;
}

/** La última cotización de un instrumento. */
export interface PortfolioQuote {
  /** Último precio, en la divisa del instrumento. */
  price: number;
  /** Cierre anterior (ajustado por split, como lo da el proveedor). */
  previousClose: number;
  /** Momento de la cotización, en formato ISO 8601. */
  at: string;
  /** Fecha de la sesión de la cotización (`YYYY-MM-DD`; ver `quoteSessionDate` de `@invertir/market-data`). */
  sessionDate: string;
}

/** Cierre de una vela diaria. */
export interface DailyClose {
  /** Fecha de la sesión, `YYYY-MM-DD`. */
  date: string;
  /** Precio de cierre. */
  close: number;
}
