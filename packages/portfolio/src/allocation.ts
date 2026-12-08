import { majorCurrency, type AllocationSlice, type PortfolioAllocation } from '@invertir/shared';

import { ZERO, toNumber, type Dec } from './decimal';
import type { LedgerInstrument } from './types';

/** Una posición abierta con su valor en la divisa base (`null` si no se puede calcular). */
export interface AllocationEntry {
  instrument: LedgerInstrument;
  valueBase: Dec | null;
}

/** Texto en español de los tipos de instrumento que se pueden tener. */
const TYPE_LABELS: Readonly<Record<string, string>> = {
  stock: 'Acciones',
  etf: 'ETF',
  crypto: 'Criptomonedas',
};

/** Industria con la que se agrupa un instrumento: los ETF y la cripto tienen la suya. */
export function industryOf(instrument: LedgerInstrument): string {
  const { type } = instrument.summary;
  if (type === 'etf') return 'ETF';
  if (type === 'crypto') return 'Criptomonedas';
  const industry = instrument.industry?.trim();
  return industry ? industry : 'Sin clasificar';
}

/** Valor total de las posiciones que tienen valor en la divisa base. */
export function allocatableTotal(entries: readonly AllocationEntry[]): Dec {
  let total: Dec = ZERO;
  for (const entry of entries) {
    if (entry.valueBase !== null) total = total.plus(entry.valueBase);
  }
  return total;
}

/** Agrupa los valores por una clave y los devuelve de mayor a menor, con su fracción del total. */
function slices(
  entries: readonly AllocationEntry[],
  total: Dec,
  describe: (instrument: LedgerInstrument) => { key: string; label: string },
): AllocationSlice[] {
  if (!total.gt(0)) return [];
  const groups = new Map<string, { label: string; value: Dec }>();
  for (const { instrument, valueBase } of entries) {
    if (valueBase === null) continue;
    const { key, label } = describe(instrument);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, { label, value: valueBase });
    else group.value = group.value.plus(valueBase);
  }
  return [...groups.entries()]
    .sort((a, b) => b[1].value.comparedTo(a[1].value) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([key, { label, value }]) => ({
      key,
      label,
      value: toNumber(value),
      weight: toNumber(value.div(total)),
    }));
}

/**
 * Distribución del valor del portafolio en la divisa base, de la porción mayor a la menor. Solo cuentan
 * las posiciones que tienen valor en la base, así que los pesos de cada lista suman 1.
 *
 * - Por instrumento: el símbolo.
 * - Por tipo: "Acciones", "ETF" o "Criptomonedas".
 * - Por industria: la del instrumento; los ETF van en "ETF", la cripto en "Criptomonedas" y las
 *   acciones sin industria en "Sin clasificar".
 * - Por divisa: la de cotización, con `GBX` agrupada con `GBP`.
 */
export function buildAllocation(entries: readonly AllocationEntry[]): PortfolioAllocation {
  const total = allocatableTotal(entries);
  return {
    byInstrument: slices(entries, total, ({ summary }) => ({
      key: summary.symbol,
      label: summary.symbol,
    })),
    byType: slices(entries, total, ({ summary }) => ({
      key: summary.type,
      label: TYPE_LABELS[summary.type] ?? summary.type,
    })),
    byIndustry: slices(entries, total, (instrument) => {
      const industry = industryOf(instrument);
      return { key: industry, label: industry };
    }),
    byCurrency: slices(entries, total, ({ summary }) => {
      const { currency } = majorCurrency(summary.currency);
      return { key: currency, label: currency };
    }),
  };
}
