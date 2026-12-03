import { isIrishListed, supportsIntraday } from '@invertir/market-data';
import {
  INDEX_PROXIES,
  MOVERS_LIMIT,
  OVERVIEW_SECTION_IDS,
  OVERVIEW_SECTION_TITLES,
  type MarketMovers,
  type MarketOverview,
  type OverviewItem,
  type OverviewSection,
  type OverviewSectionId,
} from '@invertir/shared';

import { toQuote } from '../instruments/instruments.mapper';
import type { OverviewRow } from './markets.types';

/** Secciones de las que salen los más alcistas, bajistas y activos (los valores de EE.UU.). */
const MOVERS_SECTIONS: ReadonlySet<OverviewSectionId> = new Set(['indices', 'stocks', 'etfs']);

/** Orden por símbolo, por unidades de código (no depende del idioma ni de la BD). */
const bySymbol = (a: OverviewItem, b: OverviewItem): number =>
  a.instrument.symbol < b.instrument.symbol
    ? -1
    : a.instrument.symbol > b.instrument.symbol
      ? 1
      : 0;

/** Sección de la portada a la que pertenece un instrumento, o `null` si no sale en ninguna. */
export function sectionOf(instrument: OverviewRow['instrument']): OverviewSectionId | null {
  if (Object.hasOwn(INDEX_PROXIES, instrument.symbol)) return 'indices';
  if (isIrishListed(instrument.symbol)) return 'irish-etfs';
  switch (instrument.type) {
    case 'stock':
      return 'stocks';
    case 'etf':
      return 'etfs';
    case 'forex':
      return 'forex';
    case 'crypto':
      return 'crypto';
    default:
      return null;
  }
}

/**
 * Elemento de la portada (y de los favoritos): el `label` es el nombre del índice (`indices`) o el
 * propio símbolo.
 */
export function toOverviewItem(row: OverviewRow): OverviewItem {
  const { symbol } = row.instrument;
  return {
    instrument: row.instrument,
    label: INDEX_PROXIES[symbol] ?? symbol,
    quote: row.quote ? toQuote(symbol, row.quote) : null,
    sparkline: row.closes,
    intraday: supportsIntraday(symbol),
  };
}

/** Los `MOVERS_LIMIT` primeros de la lista, ordenados con `compare` y desempatados por símbolo. */
function top(
  items: readonly OverviewItem[],
  compare: (a: OverviewItem, b: OverviewItem) => number,
): OverviewItem[] {
  return [...items].sort((a, b) => compare(a, b) || bySymbol(a, b)).slice(0, MOVERS_LIMIT);
}

/**
 * Más alcistas, más bajistas y más activos entre los valores de EE.UU. con cotización (`indices`,
 * `stocks` y `etfs`; no los ETF irlandeses, ni las divisas ni la cripto).
 *
 * - `gainers`: variación porcentual mayor que 0, de mayor a menor.
 * - `losers`: variación porcentual menor que 0, de la mayor caída a la menor.
 * - `mostActive`: volumen mayor que 0, de mayor a menor.
 */
export function buildMovers(sections: readonly OverviewSection[]): MarketMovers {
  const candidates = sections
    .filter((section) => MOVERS_SECTIONS.has(section.id))
    .flatMap((section) => section.items)
    .filter(
      (item): item is OverviewItem & { quote: NonNullable<OverviewItem['quote']> } =>
        item.quote !== null,
    );
  return {
    gainers: top(
      candidates.filter((item) => item.quote.changePercent > 0),
      (a, b) => (b.quote?.changePercent ?? 0) - (a.quote?.changePercent ?? 0),
    ),
    losers: top(
      candidates.filter((item) => item.quote.changePercent < 0),
      (a, b) => (a.quote?.changePercent ?? 0) - (b.quote?.changePercent ?? 0),
    ),
    mostActive: top(
      candidates.filter((item) => item.quote.volume > 0),
      (a, b) => (b.quote?.volume ?? 0) - (a.quote?.volume ?? 0),
    ),
  };
}

/**
 * Construye la portada de mercados a partir de los instrumentos seguidos.
 *
 * - Las secciones van en el orden de `OVERVIEW_SECTION_IDS`, con el título de
 *   `OVERVIEW_SECTION_TITLES`, y las vacías se omiten.
 * - `indices` va en el orden de las claves de `INDEX_PROXIES`; el resto, por símbolo.
 */
export function buildOverview(rows: readonly OverviewRow[], generatedAt: Date): MarketOverview {
  const itemsBySection = new Map<OverviewSectionId, OverviewItem[]>();
  for (const row of rows) {
    const id = sectionOf(row.instrument);
    if (id === null) continue;
    itemsBySection.set(id, [...(itemsBySection.get(id) ?? []), toOverviewItem(row)]);
  }

  const indexOrder = Object.keys(INDEX_PROXIES);
  const sections: OverviewSection[] = [];
  for (const id of OVERVIEW_SECTION_IDS) {
    const items = itemsBySection.get(id);
    if (!items || items.length === 0) continue;
    items.sort(
      id === 'indices'
        ? (a, b) =>
            indexOrder.indexOf(a.instrument.symbol) - indexOrder.indexOf(b.instrument.symbol)
        : bySymbol,
    );
    sections.push({ id, title: OVERVIEW_SECTION_TITLES[id], items });
  }

  return { sections, movers: buildMovers(sections), generatedAt: generatedAt.toISOString() };
}
