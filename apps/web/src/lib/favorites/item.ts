import type {
  FavoritesResponse,
  InstrumentDetail,
  OverviewItem,
  OverviewSectionId,
} from '@invertir/shared';

/**
 * Datos de una ficha como elemento de la portada: lo que `toggle` necesita para mostrar el
 * instrumento en "Mis favoritos" en cuanto se marca (sin esperar a la API).
 */
export function itemFromInstrument(instrument: InstrumentDetail): OverviewItem {
  return {
    instrument: {
      symbol: instrument.symbol,
      name: instrument.name,
      exchange: instrument.exchange,
      type: instrument.type,
      currency: instrument.currency,
      ...(instrument.micCode ? { micCode: instrument.micCode } : {}),
    },
    label: instrument.symbol,
    quote: instrument.quote,
    sparkline: [],
    intraday: instrument.intraday,
  };
}

/**
 * Sección de la portada a la que equivale un favorito, para escribir su precio y decidir el
 * volumen como en las demás tablas. Un instrumento sin datos intradía es un ETF irlandés (los
 * únicos que solo tienen velas diarias).
 */
export function favoriteSectionId(item: OverviewItem): OverviewSectionId {
  if (!item.intraday) return 'irish-etfs';
  return item.instrument.type === 'etf' ? 'etfs' : 'stocks';
}

/**
 * Frase sobre la frecuencia de los precios de los favoritos: "Precios cada N min" si el intervalo
 * de sondeo del worker es de 60 s o más, "Precios en vivo" si es menor, y `null` si no se conoce.
 */
export function quoteIntervalText(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  if (seconds < 60) return 'Precios en vivo';
  return `Precios cada ${Math.round(seconds / 60)} min`;
}

/** Comprueba de forma laxa que una respuesta de la API tenga la forma de `FavoritesResponse`. */
export function isFavoritesResponse(value: unknown): value is FavoritesResponse {
  if (typeof value !== 'object' || value === null) return false;
  const { items, max } = value as Partial<FavoritesResponse>;
  return Array.isArray(items) && typeof max === 'number';
}
