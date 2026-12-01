import {
  OVERVIEW_SECTION_TITLES,
  type InstrumentType,
  type MarketOverview,
  type OverviewItem,
  type OverviewSection,
  type OverviewSectionId,
  type Quote,
} from '@invertir/shared';
import { makeQuote } from '@/lib/realtime/test-utils';

interface ItemOptions {
  name?: string;
  label?: string;
  currency?: string;
  intraday?: boolean;
  quote?: Partial<Quote> | null;
  sparkline?: number[];
}

/** Elemento de la portada de ejemplo para los tests. */
export function makeItem(
  symbol: string,
  type: InstrumentType,
  options: ItemOptions = {},
): OverviewItem {
  const quote =
    options.quote === null
      ? null
      : makeQuote(symbol, { price: 100, change: 1, changePercent: 1, ...options.quote });
  return {
    instrument: {
      symbol,
      name: options.name ?? `${symbol} Inc.`,
      exchange: type === 'forex' ? 'FOREX' : 'NASDAQ',
      type,
      currency: options.currency ?? 'USD',
    },
    label: options.label ?? symbol,
    quote,
    sparkline: options.sparkline ?? [90, 95, 92, 100],
    intraday: options.intraday ?? true,
  };
}

export function makeSection(id: OverviewSectionId, items: OverviewItem[]): OverviewSection {
  return { id, title: OVERVIEW_SECTION_TITLES[id], items };
}

export const SPY = makeItem('SPY', 'etf', {
  label: 'S&P 500',
  name: 'SPDR S&P 500 ETF Trust',
  quote: { price: 726.4, change: -7.84, changePercent: -1.0678, volume: 2_464_601 },
});
export const AAPL = makeItem('AAPL', 'stock', {
  name: 'Apple Inc.',
  quote: { price: 192.5, change: 2.5, changePercent: 1.32, volume: 51_200_000 },
});
export const MSFT = makeItem('MSFT', 'stock', {
  name: 'Microsoft Corporation',
  quote: { price: 410.1, change: -3.2, changePercent: -0.77, volume: 22_100_000 },
});
export const CSPX = makeItem('CSPX.L', 'etf', {
  name: 'iShares Core S&P 500 UCITS ETF',
  intraday: false,
  quote: { price: 612.3, change: 1.1, changePercent: 0.18, volume: 120_000 },
});
export const EQQQ = makeItem('EQQQ.L', 'etf', {
  name: 'Invesco EQQQ Nasdaq-100 UCITS ETF',
  currency: 'GBX',
  intraday: false,
  quote: { price: 50_100, change: -120, changePercent: -0.24, volume: 80_000 },
});
export const EURUSD = makeItem('EUR/USD', 'forex', {
  name: 'Euro / US Dollar',
  quote: { price: 1.08024, change: -0.00062, changePercent: -0.0574, volume: 0 },
});
export const BTC = makeItem('BTC/USD', 'crypto', {
  name: 'Bitcoin / US Dollar',
  quote: { price: 67_123.456, change: 812.3, changePercent: 1.22, volume: 0 },
});

/** Portada de ejemplo con todas las secciones y movers. */
export const SAMPLE_OVERVIEW: MarketOverview = {
  sections: [
    makeSection('indices', [
      SPY,
      makeItem('QQQ', 'etf', { label: 'Nasdaq 100', name: 'Invesco QQQ Trust' }),
      makeItem('DIA', 'etf', { label: 'Dow Jones', name: 'SPDR Dow Jones Industrial Average ETF' }),
      makeItem('IWM', 'etf', { label: 'Russell 2000', name: 'iShares Russell 2000 ETF' }),
    ]),
    makeSection('stocks', [AAPL, MSFT]),
    makeSection('irish-etfs', [CSPX, EQQQ]),
    makeSection('forex', [EURUSD]),
    makeSection('crypto', [BTC]),
  ],
  movers: { gainers: [AAPL], losers: [MSFT, SPY], mostActive: [AAPL, MSFT] },
  generatedAt: '2026-12-01T14:34:05.000Z',
};
