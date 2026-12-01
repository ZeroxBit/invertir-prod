import type { InstrumentSummary } from './api';
import type { Quote } from './market';

/** Identificadores de las secciones de la portada de mercados, en el orden en que se muestran. */
export const OVERVIEW_SECTION_IDS = [
  'indices',
  'stocks',
  'etfs',
  'irish-etfs',
  'forex',
  'crypto',
] as const;

/** Identificador de una sección de la portada de mercados. */
export type OverviewSectionId = (typeof OVERVIEW_SECTION_IDS)[number];

/** Título en español de cada sección de la portada. */
export const OVERVIEW_SECTION_TITLES: Readonly<Record<OverviewSectionId, string>> = {
  indices: 'Índices (vía ETF)',
  stocks: 'Acciones',
  etfs: 'ETF de EE.UU.',
  'irish-etfs': 'ETF irlandeses (UCITS)',
  forex: 'Divisas',
  crypto: 'Criptomonedas',
};

/**
 * Índices representados por su ETF (el plan gratuito de datos no da índices): símbolo del ETF y
 * nombre corto del índice que se muestra en la portada.
 */
export const INDEX_PROXIES: Readonly<Record<string, string>> = {
  SPY: 'S&P 500',
  QQQ: 'Nasdaq 100',
  DIA: 'Dow Jones',
  IWM: 'Russell 2000',
};

/** Número de sesiones diarias que abarca la minigráfica (`sparkline`) de cada elemento. */
export const SPARKLINE_SESSIONS = 30;

/** Número de instrumentos que muestra cada lista de `MarketMovers`. */
export const MOVERS_LIMIT = 5;

/** Un instrumento de la portada de mercados, con lo necesario para pintar su fila o tarjeta. */
export interface OverviewItem {
  /** Resumen del instrumento. */
  instrument: InstrumentSummary;
  /** Nombre corto para la portada; por ejemplo, "S&P 500" para SPY. */
  label: string;
  /** Última cotización conocida, o `null` si todavía no hay ninguna. */
  quote: Quote | null;
  /**
   * Cierres diarios de las últimas {@link SPARKLINE_SESSIONS} sesiones, de antiguo a reciente. Puede
   * tener menos si hay menos histórico.
   */
  sparkline: number[];
  /** `false` si el instrumento solo tiene velas diarias (ETF irlandeses). */
  intraday: boolean;
}

/** Una sección de la portada (por ejemplo, "Acciones") con sus instrumentos. */
export interface OverviewSection {
  /** Identificador de la sección. */
  id: OverviewSectionId;
  /** Título en español (ver {@link OVERVIEW_SECTION_TITLES}). */
  title: string;
  /** Instrumentos de la sección, en el orden en que se muestran. */
  items: OverviewItem[];
}

/** Los instrumentos que más se mueven en la sesión, para la portada. */
export interface MarketMovers {
  /** Los que más suben (mayor variación porcentual), de mayor a menor. Hasta {@link MOVERS_LIMIT}. */
  gainers: OverviewItem[];
  /** Los que más bajan (menor variación porcentual), de mayor caída a menor. Hasta {@link MOVERS_LIMIT}. */
  losers: OverviewItem[];
  /** Los de más volumen negociado, de mayor a menor. Hasta {@link MOVERS_LIMIT}. */
  mostActive: OverviewItem[];
}

/** Respuesta de la portada de mercados. */
export interface MarketOverview {
  /** Secciones de la portada, en el orden de {@link OVERVIEW_SECTION_IDS}. */
  sections: OverviewSection[];
  /** Los que más suben, los que más bajan y los más activos. */
  movers: MarketMovers;
  /** Momento en que se generó la respuesta, en formato ISO 8601. */
  generatedAt: string;
}
