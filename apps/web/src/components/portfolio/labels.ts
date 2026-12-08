import type { InstrumentType, TransactionType } from '@invertir/shared';

/** Nombre en español de cada tipo de operación. */
export const TRANSACTION_TYPE_LABELS: Readonly<Record<TransactionType, string>> = {
  buy: 'Compra',
  sell: 'Venta',
  dividend: 'Dividendo',
  split: 'Split',
};

/** Nombre en español de cada tipo de instrumento que se puede tener. */
export const HOLDING_TYPE_LABELS: Readonly<Partial<Record<InstrumentType, string>>> = {
  stock: 'Acciones',
  etf: 'ETF',
  crypto: 'Cripto',
};
