import type { FundamentalsStatus, InstrumentType } from '@invertir/shared';

/** Lo que hace falta saber de un instrumento para servir sus fundamentales. */
export interface InstrumentLookup {
  id: number;
  symbol: string;
  type: InstrumentType;
  /** Divisa de los importes. */
  currency: string;
}

/** Fila de `fundamentals_status`. */
export interface StatusRow {
  status: FundamentalsStatus;
  message: string | null;
  requestedAt: Date | null;
  secFetchedAt: Date | null;
  finnhubFetchedAt: Date | null;
  updatedAt: Date;
}

/** Fila de `company_profiles`. */
export interface ProfileRow {
  cik: string;
  legalName: string;
  sicCode: string | null;
  sicDescription: string | null;
  industry: string | null;
  fiscalYearEnd: string | null;
  stateOfIncorporation: string | null;
  website: string | null;
  ipoDate: Date | null;
  sharesOutstanding: number | null;
  marketCap: number | null;
  beta: number | null;
}

/** Fila de `financial_statements`; `data` es el JSON de las partidas, sin validar. */
export interface StatementDbRow {
  periodType: 'annual' | 'quarter';
  periodEnd: Date;
  fiscalYear: number;
  fiscalPeriod: string;
  form: string | null;
  filedAt: Date | null;
  derived: boolean;
  data: unknown;
}

/** Fila de `earnings_reports`. */
export interface EarningsDbRow {
  fiscalYear: number;
  fiscalQuarter: number;
  periodEnd: Date | null;
  reportDate: Date | null;
  epsActual: number | null;
  epsEstimate: number | null;
  revenueActual: number | null;
  revenueEstimate: number | null;
}

/** Fila de `analyst_recommendations`. */
export interface RecommendationDbRow {
  period: Date;
  strongBuy: number;
  buy: number;
  hold: number;
  sell: number;
  strongSell: number;
}

/** Última cotización de un instrumento (`quotes_latest`). */
export interface QuoteSnapshot {
  price: number;
  quotedAt: Date;
}
