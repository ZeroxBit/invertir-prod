import type { InstrumentSummary, OverviewSectionId } from '@invertir/shared';
import type { PriceFormatOptions } from '@/lib/format';

/** Texto de apoyo bajo el título de cada sección de la portada. */
export const SECTION_DESCRIPTIONS: Readonly<Record<OverviewSectionId, string>> = {
  indices:
    'Cada índice se muestra con el ETF que lo replica; el precio es el del ETF, no el nivel del índice.',
  stocks: 'Acciones de EE.UU. Precios en dólares (USD).',
  etfs: 'ETF de EE.UU. Precios en dólares (USD).',
  'irish-etfs':
    'ETF UCITS de Londres y Xetra, cada uno en su divisa. Se actualizan una vez al día, al cierre.',
  forex: 'Tipos de cambio.',
  crypto: 'Precios en dólares (USD).',
};

/** ¿Muestra la sección la columna de volumen? Las divisas y la cripto no traen volumen. */
export function showsVolume(id: OverviewSectionId): boolean {
  return id !== 'forex' && id !== 'crypto';
}

/**
 * Divisa que se escribe junto al precio en una tabla de la portada. En las secciones que cotizan
 * en dólares (la inmensa mayoría) se omite para no repetir "USD" en cada fila y se explica en la
 * descripción de la sección. Los ETF irlandeses llevan siempre la suya (USD, EUR, GBP o GBX).
 */
export function priceCurrency(id: OverviewSectionId, currency: string): string | undefined {
  if (id === 'irish-etfs') return currency;
  return currency.toUpperCase() === 'USD' ? undefined : currency;
}

/** Opciones de `formatPrice` y `formatChange` de un instrumento (decimales según su tipo). */
export function priceOptions(
  instrument: Pick<InstrumentSummary, 'symbol' | 'type'>,
): PriceFormatOptions {
  return { symbol: instrument.symbol, type: instrument.type };
}
