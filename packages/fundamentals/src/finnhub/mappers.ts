import type { EarningsReport, FinancialStatementRow, RecommendationTrend } from '@invertir/shared';

import { isRecord, toNumber, toText } from '../internal/http';

/** Un millón: Finnhub da la capitalización y las acciones en millones. */
const MILLION = 1_000_000;

/** Perfil de la empresa según Finnhub (`/stock/profile2`), con las unidades de la plataforma. */
export interface FinnhubProfile {
  /** Nombre de la empresa. */
  name?: string;
  /** Industria según Finnhub (`Technology`, `Automobiles`...). */
  industry?: string;
  /** Sitio web. */
  website?: string;
  /** Fecha de la salida a bolsa (`YYYY-MM-DD`). */
  ipoDate?: string;
  /** Acciones en circulación, en unidades (Finnhub las da en millones). */
  sharesOutstanding?: number;
  /** Capitalización de mercado en dólares, en unidades (Finnhub la da en millones). */
  marketCap?: number;
  /** Divisa de las cifras de la empresa. */
  currency?: string;
  /** Bolsa en la que cotiza. */
  exchange?: string;
  /** País (código de dos letras). */
  country?: string;
}

/**
 * Métricas clave de Finnhub (`/stock/metric?metric=all`).
 *
 * Los campos con nombre ya están en las unidades de la plataforma (unidades y fracciones). `raw`
 * conserva TODAS las métricas numéricas tal como las da Finnhub, es decir, los porcentajes (márgenes,
 * rentabilidades, crecimientos, rendimiento por dividendo) como porcentaje (`27.6` es 27,6 %) y la
 * capitalización y el valor empresa en millones.
 */
export interface FinnhubMetrics {
  /** Beta (volatilidad frente al mercado). */
  beta?: number;
  /** Capitalización de mercado en dólares, en unidades. */
  marketCap?: number;
  /** Acciones en circulación, en unidades, si las métricas las traen. */
  sharesOutstanding?: number;
  /** Rendimiento por dividendo anual indicado, como fracción (`0,005` es 0,5 %). */
  dividendYield?: number;
  /** Máximo de las últimas 52 semanas. */
  week52High?: number;
  /** Mínimo de las últimas 52 semanas. */
  week52Low?: number;
  /** Todas las métricas numéricas, con las unidades originales de Finnhub. */
  raw: Readonly<Record<string, number>>;
}

/** Traduce la respuesta de `/stock/profile2`; `null` si Finnhub no conoce la empresa (responde `{}`). */
export function mapProfile(body: unknown): FinnhubProfile | null {
  if (!isRecord(body)) return null;
  const profile: FinnhubProfile = {};
  const name = toText(body.name);
  if (name) profile.name = name;
  const industry = toText(body.finnhubIndustry);
  if (industry) profile.industry = industry;
  const website = toText(body.weburl);
  if (website) profile.website = website;
  const ipo = toText(body.ipo);
  if (ipo && /^\d{4}-\d{2}-\d{2}$/.test(ipo)) profile.ipoDate = ipo;
  const shares = toNumber(body.shareOutstanding);
  if (shares !== undefined && shares > 0) profile.sharesOutstanding = Math.round(shares * MILLION);
  const marketCap = toNumber(body.marketCapitalization);
  if (marketCap !== undefined && marketCap > 0) profile.marketCap = Math.round(marketCap * MILLION);
  const currency = toText(body.currency);
  if (currency) profile.currency = currency;
  const exchange = toText(body.exchange);
  if (exchange) profile.exchange = exchange;
  const country = toText(body.country);
  if (country) profile.country = country;
  return Object.keys(profile).length > 0 ? profile : null;
}

/** Traduce la respuesta de `/stock/metric`; `null` si Finnhub no trae métricas de la empresa. */
export function mapMetrics(body: unknown): FinnhubMetrics | null {
  if (!isRecord(body) || !isRecord(body.metric)) return null;
  const raw: Record<string, number> = {};
  for (const [key, value] of Object.entries(body.metric)) {
    const number = toNumber(value);
    if (number !== undefined && typeof value === 'number') raw[key] = number;
  }
  if (Object.keys(raw).length === 0) return null;

  const metrics: FinnhubMetrics = { raw };
  if (raw.beta !== undefined) metrics.beta = raw.beta;
  if (raw.marketCapitalization !== undefined && raw.marketCapitalization > 0) {
    metrics.marketCap = Math.round(raw.marketCapitalization * MILLION);
  }
  if (raw.shareOutstanding !== undefined && raw.shareOutstanding > 0) {
    metrics.sharesOutstanding = Math.round(raw.shareOutstanding * MILLION);
  }
  if (raw.dividendYieldIndicatedAnnual !== undefined) {
    metrics.dividendYield = raw.dividendYieldIndicatedAnnual / 100;
  }
  if (raw['52WeekHigh'] !== undefined) metrics.week52High = raw['52WeekHigh'];
  if (raw['52WeekLow'] !== undefined) metrics.week52Low = raw['52WeekLow'];
  return metrics;
}

function toInt(value: unknown): number | undefined {
  const number = toNumber(value);
  return number !== undefined && Number.isInteger(number) ? number : undefined;
}

function toDate(value: unknown): string | undefined {
  const text = toText(value);
  return text && /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : undefined;
}

/** Traduce una fila de `/stock/earnings` (un trimestre ya presentado). */
export function mapEarningsRow(row: unknown): EarningsReport | undefined {
  if (!isRecord(row)) return undefined;
  const fiscalYear = toInt(row.year);
  const fiscalQuarter = toInt(row.quarter);
  if (fiscalYear === undefined || fiscalQuarter === undefined) return undefined;
  if (fiscalQuarter < 1 || fiscalQuarter > 4) return undefined;
  const periodEnd = toDate(row.period);
  return {
    fiscalYear,
    fiscalQuarter,
    ...(periodEnd ? { periodEnd } : {}),
    epsActual: toNumber(row.actual) ?? null,
    epsEstimate: toNumber(row.estimate) ?? null,
    revenueActual: null,
    revenueEstimate: null,
  };
}

/** Traduce una fila de `/calendar/earnings` (próximos resultados). */
export function mapCalendarRow(row: unknown): EarningsReport | undefined {
  if (!isRecord(row)) return undefined;
  const fiscalYear = toInt(row.year);
  const fiscalQuarter = toInt(row.quarter);
  if (fiscalYear === undefined || fiscalQuarter === undefined) return undefined;
  if (fiscalQuarter < 1 || fiscalQuarter > 4) return undefined;
  const reportDate = toDate(row.date);
  return {
    fiscalYear,
    fiscalQuarter,
    ...(reportDate ? { reportDate } : {}),
    epsActual: toNumber(row.epsActual) ?? null,
    epsEstimate: toNumber(row.epsEstimate) ?? null,
    revenueActual: toNumber(row.revenueActual) ?? null,
    revenueEstimate: toNumber(row.revenueEstimate) ?? null,
  };
}

/** Traduce una fila de `/stock/recommendation`. */
export function mapRecommendationRow(row: unknown): RecommendationTrend | undefined {
  if (!isRecord(row)) return undefined;
  const period = toDate(row.period);
  if (!period) return undefined;
  const count = (value: unknown) => {
    const number = toInt(value);
    return number !== undefined && number >= 0 ? number : 0;
  };
  return {
    period,
    strongBuy: count(row.strongBuy),
    buy: count(row.buy),
    hold: count(row.hold),
    sell: count(row.sell),
    strongSell: count(row.strongSell),
  };
}

/** Días de diferencia máxima para emparejar por fecha un trimestre de Finnhub con uno de la SEC. */
const PERIOD_MATCH_DAYS = 10;

const MS_PER_DAY = 86_400_000;

/** Opciones de {@link alignEarningsToQuarters}. */
export interface AlignEarningsOptions {
  /**
   * Si es `true` (por defecto), el `revenueActual` que falta (`/stock/earnings` no lo trae) se
   * completa con los ingresos del trimestre de la SEC.
   */
  fillRevenue?: boolean;
}

/**
 * Empareja los resultados de Finnhub con los trimestres normalizados de la SEC.
 *
 * Finnhub fecha los trimestres con el fin de trimestre de calendario redondeado (`2026-09-30`), que
 * no coincide con el cierre fiscal de empresas de 52/53 semanas (`2026-09-26`). Se empareja por año
 * y trimestre fiscales; si la SEC no tiene ese trimestre con la misma etiqueta, por la fecha más
 * cercana (a menos de 10 días). Los resultados emparejados reciben el `periodEnd` fiscal real; los
 * demás se devuelven sin cambios.
 */
export function alignEarningsToQuarters(
  earnings: readonly EarningsReport[],
  quarters: readonly FinancialStatementRow[],
  options: AlignEarningsOptions = {},
): EarningsReport[] {
  const fillRevenue = options.fillRevenue ?? true;
  return earnings.map((report) => {
    const label = `Q${report.fiscalQuarter}`;
    let match = quarters.find(
      (row) => row.fiscalYear === report.fiscalYear && row.fiscalPeriod === label,
    );
    if (!match && report.periodEnd) {
      const target = Date.parse(`${report.periodEnd}T00:00:00Z`);
      let bestGap = PERIOD_MATCH_DAYS * MS_PER_DAY;
      for (const row of quarters) {
        const gap = Math.abs(Date.parse(`${row.periodEnd}T00:00:00Z`) - target);
        if (gap <= bestGap) {
          match = row;
          bestGap = gap;
        }
      }
    }
    if (!match) return { ...report };
    return {
      ...report,
      periodEnd: match.periodEnd,
      revenueActual: report.revenueActual ?? (fillRevenue ? (match.income.revenue ?? null) : null),
    };
  });
}
