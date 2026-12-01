import type { InstrumentType } from '@invertir/shared';

const TYPE_LABEL: Record<InstrumentType, string> = {
  stock: 'Acción',
  etf: 'ETF',
  forex: 'Divisa',
  crypto: 'Cripto',
  index: 'Índice',
  commodity: 'Materia prima',
  bond: 'Bono',
};

/** Nombre en español de la clase de instrumento, para la insignia de cada resultado. */
export function instrumentTypeLabel(type: InstrumentType): string {
  return TYPE_LABEL[type];
}
