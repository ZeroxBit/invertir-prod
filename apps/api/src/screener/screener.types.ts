import type { ScreenerType } from '@invertir/shared';

/**
 * Un valor del universo del filtro con lo que traen la cotización y el perfil, tal como lo devuelve
 * la consulta de universo (`ScreenerRepository.loadUniverse`).
 */
export interface UniverseRecord {
  id: number;
  symbol: string;
  name: string;
  type: ScreenerType;
  exchange: string;
  currency: string;
  /** Cotización (`quotes_latest`); todos `null` si el valor solo tiene perfil. */
  price: number | null;
  changePercent: number | null;
  volume: number | null;
  quotedAt: Date | null;
  /** Perfil (`company_profiles`); todos `null` si el valor solo tiene cotización. */
  hasProfile: boolean;
  industry: string | null;
  marketCap: number | null;
  sharesOutstanding: number | null;
  beta: number | null;
  sicCode: string | null;
  /** Cuándo cargó el worker el perfil de Finnhub (`fundamentals_status.finnhub_fetched_at`). */
  profileFetchedAt: Date | null;
}

/** Máximo y mínimo de 52 semanas de un valor (las velas diarias de los últimos 365 días). */
export interface Range52w {
  high: number;
  low: number;
}
