import type {
  FinnhubMetrics,
  FinnhubProfile,
  SecCompanyData,
  SecSubmissions,
  TickerMap,
} from '@invertir/fundamentals';
import type { EarningsReport, RecommendationTrend } from '@invertir/shared';

/**
 * Lo que el worker usa de `SecClient`. El cliente real lo cumple; los tests pasan otro que lee las
 * fixtures de `packages/fundamentals`.
 */
export interface SecSource {
  getTickerMap(): Promise<TickerMap>;
  getCompanyData(symbol: string): Promise<SecCompanyData | null>;
  getSubmissions(cik: number | string): Promise<SecSubmissions | null>;
}

/** Lo que el worker usa de `FinnhubClient`. */
export interface FinnhubSource {
  getProfile(symbol: string): Promise<FinnhubProfile | null>;
  getMetrics(symbol: string): Promise<FinnhubMetrics | null>;
  getEarningsHistory(symbol: string): Promise<EarningsReport[]>;
  getNextEarnings(symbol: string): Promise<EarningsReport | null>;
  getRecommendations(symbol: string): Promise<RecommendationTrend[]>;
}
