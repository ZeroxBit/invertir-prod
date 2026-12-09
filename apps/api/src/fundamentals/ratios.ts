import { computeRatios } from '@invertir/fundamentals';
import type {
  FinancialStatementRow,
  FundamentalRatios,
  MarketDataKind,
  PriceSource,
} from '@invertir/shared';

import type { ProfileRow, QuoteSnapshot } from './fundamentals.types';

/**
 * Periodos anuales y trimestrales que se leen para calcular los ratios (y sus crecimientos). Los
 * usan la pestaña Ratios y el filtro de acciones, para que den el mismo P/E y el mismo rendimiento.
 */
export const RATIOS_ANNUAL_ROWS = 3;
export const RATIOS_QUARTER_ROWS = 8;

/** Datos para {@link buildRatios}. */
export interface BuildRatiosInput {
  /** Años, del más reciente al más antiguo. */
  annual: readonly FinancialStatementRow[];
  /** Trimestres, del más reciente al más antiguo. */
  quarter: readonly FinancialStatementRow[];
  /** Última cotización de la acción (`quotes_latest`), o `null` si no se sigue. */
  quote: QuoteSnapshot | null;
  /** Perfil de la empresa (basta con las acciones, la capitalización y la beta), o `null` si todavía no hay. */
  profile: Pick<ProfileRow, 'marketCap' | 'sharesOutstanding' | 'beta'> | null;
  /** Cuándo cargó el worker el perfil de Finnhub (fecha del precio implícito del perfil). */
  profileFetchedAt: Date | null;
  /** Origen de las cotizaciones guardadas; `null` (sin valor registrado) cuenta como `real`. */
  marketDataKind: MarketDataKind | null;
  /** `true` si la empresa es una entidad financiera (SIC de 6000 a 6799). */
  isFinancial: boolean;
}

/** El precio con el que se calculan los ratios y de dónde sale. */
export interface PriceReading {
  price: number | null;
  asOf: Date | null;
  source: PriceSource | null;
}

const noPrice = (): PriceReading => ({ price: null, asOf: null, source: null });

/**
 * Precio implícito del perfil de Finnhub, `marketCap / sharesOutstanding`, con la fecha en que se
 * cargó el perfil; `null` si el perfil no trae capitalización y acciones válidas.
 */
function profilePrice(
  profile: Pick<ProfileRow, 'marketCap' | 'sharesOutstanding'> | null,
  profileFetchedAt: Date | null,
): PriceReading | null {
  const marketCap = profile?.marketCap;
  const shares = profile?.sharesOutstanding;
  if (
    typeof marketCap === 'number' &&
    typeof shares === 'number' &&
    Number.isFinite(marketCap) &&
    Number.isFinite(shares) &&
    marketCap > 0 &&
    shares > 0
  ) {
    return { price: marketCap / shares, asOf: profileFetchedAt, source: 'profile' };
  }
  return null;
}

/**
 * Precio para los ratios. Depende del origen de las cotizaciones (`marketDataKind`):
 *
 * - Cotizaciones simuladas (`mock`): NUNCA se usa la cotización, porque es inventada y falsearía
 *   el P/E y el resto de ratios de precio. Solo vale el precio implícito del perfil de Finnhub,
 *   `marketCap / sharesOutstanding`, que es real (fuente `profile`, con la fecha de Finnhub).
 * - Cotizaciones reales (`real`, o sin valor registrado): el más reciente entre la cotización
 *   (`quote`, con la fecha de la cotización) y el precio implícito del perfil. Así, una acción que
 *   ya no se sigue y conserva una cotización vieja no le gana a un perfil más nuevo. Con la misma
 *   fecha, o si el perfil no tiene fecha, gana la cotización.
 *
 * Sin ningún precio válido devuelve `null`: los ratios que usan el precio quedan en `null`, mejor
 * un hueco que una cifra falsa.
 */
export function readPrice(
  quote: QuoteSnapshot | null,
  profile: Pick<ProfileRow, 'marketCap' | 'sharesOutstanding'> | null,
  profileFetchedAt: Date | null,
  marketDataKind: MarketDataKind | null,
): PriceReading {
  const fromProfile = profilePrice(profile, profileFetchedAt);
  if (marketDataKind === 'mock') return fromProfile ?? noPrice();

  const fromQuote: PriceReading | null =
    quote !== null && Number.isFinite(quote.price) && quote.price > 0
      ? { price: quote.price, asOf: quote.quotedAt, source: 'quote' }
      : null;
  if (fromQuote === null) return fromProfile ?? noPrice();
  if (fromProfile === null) return fromQuote;

  const quotedAt = fromQuote.asOf?.getTime() ?? 0;
  const profileIsNewer = fromProfile.asOf !== null && fromProfile.asOf.getTime() > quotedAt;
  return profileIsNewer ? fromProfile : fromQuote;
}

/**
 * Ratios de la acción: `computeRatios` con los estados, el precio de {@link readPrice} y, si el
 * perfil las trae, las acciones en circulación y la beta de Finnhub.
 *
 * La capitalización no se pasa: `computeRatios` la calcula como precio × acciones, así que con una
 * cotización viva no se mezcla con la capitalización (vieja) del perfil.
 *
 * En las entidades financieras (`isFinancial`), `debtToEquity` y `evEbitda` son `null`: en un banco o
 * una aseguradora la deuda y el efectivo son parte del negocio y esos ratios no son significativos.
 */
export function buildRatios(input: BuildRatiosInput): FundamentalRatios {
  const { price, asOf, source } = readPrice(
    input.quote,
    input.profile,
    input.profileFetchedAt,
    input.marketDataKind,
  );
  const ratios = computeRatios({
    annual: input.annual,
    quarter: input.quarter,
    price,
    sharesOutstanding: input.profile?.sharesOutstanding ?? null,
    beta: input.profile?.beta ?? null,
    asOf,
  });
  return {
    ...ratios,
    ...(input.isFinancial && { debtToEquity: null, evEbitda: null }),
    priceSource: source,
  };
}
