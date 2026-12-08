import { symbolToSlug } from '@invertir/shared';

/** Pestañas de la ficha de un instrumento que son rutas propias (el resumen es la ruta base). */
export type InstrumentTab =
  | 'grafico'
  | 'tecnico'
  | 'finanzas'
  | 'ratios'
  | 'resultados'
  | 'perfil'
  | 'noticias'
  | 'historicos';

/**
 * Ruta de la ficha de un instrumento: `/instrumento/<slug>` (`EUR/USD` → `/instrumento/EUR_USD`).
 * Con `tab` devuelve la de la pestaña (`/instrumento/AAPL/grafico`).
 */
export function instrumentHref(symbol: string, tab?: InstrumentTab): string {
  const base = `/instrumento/${symbolToSlug(symbol)}`;
  return tab ? `${base}/${tab}` : base;
}
