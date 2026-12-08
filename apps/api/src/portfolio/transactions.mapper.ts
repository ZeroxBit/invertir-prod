import type { PortfolioTransaction } from '@invertir/shared';

import { decimalToText, decimalToTextOrNull } from '../common/decimal-text';
import { formatDateOnly } from '../common/dates';
import { toInstrumentSummary } from '../instruments/instruments.mapper';
import type { TransactionRecord } from './portfolio.types';

/**
 * Una operación tal como la devuelve la API: los decimales como texto sin ceros de relleno y sin
 * notación científica, y la fecha como `YYYY-MM-DD`.
 */
export function toPortfolioTransaction(record: TransactionRecord): PortfolioTransaction {
  return {
    id: record.id,
    instrument: toInstrumentSummary(record.instrument),
    type: record.type,
    date: formatDateOnly(record.tradeDate),
    quantity: decimalToTextOrNull(record.quantity),
    price: decimalToTextOrNull(record.price),
    amount: decimalToTextOrNull(record.amount),
    fee: decimalToText(record.fee),
    splitFrom: record.splitFrom,
    splitTo: record.splitTo,
    fxRate: decimalToTextOrNull(record.fxRate),
    note: record.note,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
