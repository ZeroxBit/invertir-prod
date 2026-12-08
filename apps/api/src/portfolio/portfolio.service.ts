import { Inject, Injectable } from '@nestjs/common';
import {
  FX_PAIRS,
  MAX_OPEN_POSITIONS,
  fxPairsFor,
  type FxPair,
  type PortfolioCurrency,
  type PortfolioHistoryResponse,
  type PortfolioRange,
  type PortfolioResponse,
} from '@invertir/shared';
import {
  FX_MAX_AGE_DAYS,
  HISTORY_MAX_PRICE_AGE_DAYS,
  computeHistory,
  computePortfolio,
  createFxTable,
  type FxClose,
  type FxCurrentRate,
  type FxTable,
  type PortfolioComputation,
  type PortfolioQuote,
} from '@invertir/portfolio';
import { quoteSessionDate } from '@invertir/market-data';

import { CLOCK, type Clock } from '../common/clock';
import { todayForUser } from '../common/dates';
import { MarketDataKindService } from '../market-data/market-data-kind.service';
import { QuoteIntervalService } from '../market-data/quote-interval.service';
import { QuoteReaderService } from '../market-data/quote-reader.service';
import { DEFAULT_PORTFOLIO_CURRENCY, DEFAULT_PORTFOLIO_RANGE } from './dto/portfolio-query.dto';
import { PortfolioRepository, type LedgerSnapshot } from './portfolio.repository';
import { addDays, rangeStart } from './range';

/** Lo que hace falta para calcular el portafolio de ahora. */
interface CurrentState {
  ledger: LedgerSnapshot;
  computation: PortfolioComputation;
  fx: FxTable;
}

@Injectable()
export class PortfolioService {
  constructor(
    private readonly repository: PortfolioRepository,
    private readonly quotes: QuoteReaderService,
    private readonly marketDataKind: MarketDataKindService,
    private readonly quoteInterval: QuoteIntervalService,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /**
   * El portafolio de ahora: posiciones, ganancias, distribución y tipos de cambio, calculados a
   * partir de las operaciones. Las cotizaciones salen de Redis con respaldo en `quotes_latest`.
   */
  async getPortfolio(
    currency: PortfolioCurrency = DEFAULT_PORTFOLIO_CURRENCY,
  ): Promise<PortfolioResponse> {
    const today = todayForUser(this.now());
    const [{ computation }, marketDataKind, quoteIntervalSeconds] = await Promise.all([
      this.computeCurrent(currency, today),
      this.marketDataKind.read(),
      this.quoteInterval.read(),
    ]);
    return {
      ...computation,
      marketDataKind,
      quoteIntervalSeconds,
      maxOpenPositions: MAX_OPEN_POSITIONS,
    };
  }

  /**
   * Serie histórica del valor del portafolio y del capital aportado, con las velas diarias. El
   * último punto es el total de ahora (el mismo de `getPortfolio`), para que el gráfico y la
   * cabecera coincidan.
   */
  async getHistory(
    currency: PortfolioCurrency = DEFAULT_PORTFOLIO_CURRENCY,
    range: PortfolioRange = DEFAULT_PORTFOLIO_RANGE,
  ): Promise<PortfolioHistoryResponse> {
    const today = todayForUser(this.now());
    const { ledger, computation, fx } = await this.computeCurrent(currency, today);
    if (ledger.rows.length === 0) return { currency, range, points: [] };

    // Antes de la primera operación no se tiene nada: el rango empieza, como pronto, en ella.
    const firstDate = ledger.rows.reduce((min, row) => (row.date < min ? row.date : min), today);
    const requested = rangeStart(range, today);
    const from = requested === null || requested < firstDate ? firstDate : requested;
    // Para valorar el primer día hace falta el último cierre de los 10 días anteriores como máximo.
    const closes = await this.repository.findDailyCloses(
      ledger.instruments.map((instrument) => instrument.id),
      addDays(from, -HISTORY_MAX_PRICE_AGE_DAYS),
      today,
    );

    const points = computeHistory({
      transactions: ledger.rows,
      instruments: ledger.instruments,
      closes,
      fx,
      currency,
      from,
      to: today,
      current: {
        date: today,
        value: computation.totals.value,
        netContributed: computation.totals.netContributed,
      },
    });
    return { currency, range, points };
  }

  /** Calcula el portafolio con las cotizaciones y los tipos de cambio de ahora. */
  private async computeCurrent(currency: PortfolioCurrency, today: string): Promise<CurrentState> {
    const ledger = await this.repository.loadLedger();
    const symbols = ledger.instruments.map((instrument) => instrument.summary.symbol);
    const [quoteBySymbol, fx] = await Promise.all([
      this.quotes.readMany(symbols),
      this.loadFx(ledger, currency, today),
    ]);

    const quotes = new Map<number, PortfolioQuote>();
    for (const instrument of ledger.instruments) {
      const quote = quoteBySymbol.get(instrument.summary.symbol);
      if (quote === undefined) continue;
      const at = new Date(quote.updatedAt);
      quotes.set(instrument.id, {
        price: quote.price,
        previousClose: quote.previousClose,
        at: quote.updatedAt,
        sessionDate: quoteSessionDate(instrument.summary.symbol, instrument.summary.type, at),
      });
    }

    const computation = computePortfolio({
      transactions: ledger.rows,
      instruments: ledger.instruments,
      quotes,
      fx,
      currency,
    });
    return { ledger, computation, fx };
  }

  /**
   * Tipos de cambio: los cierres diarios de los pares necesarios desde una semana antes de la primera
   * operación, y el tipo de cambio ACTUAL de cada uno: la cotización del par si el worker lo sigue
   * (`is_tracked`) y tiene cotización; si no, su último cierre diario (con su fecha, por vieja que sea).
   */
  private async loadFx(
    ledger: LedgerSnapshot,
    currency: PortfolioCurrency,
    today: string,
  ): Promise<FxTable> {
    const needed = fxPairsFor(ledger.instruments.map((instrument) => instrument.summary.currency))
      // En dólares no hace falta pasar a pesos.
      .filter((pair) => currency === 'MXN' || pair !== 'USD/MXN');
    const pairs = await this.repository.findFxInstruments(needed);
    if (pairs.length === 0) return createFxTable({ daily: {}, current: {} });

    const firstDate = ledger.rows.reduce((min, row) => (row.date < min ? row.date : min), today);
    const ids = pairs.map((pair) => pair.id);
    const trackedSymbols = pairs.filter((pair) => pair.isTracked).map((pair) => pair.symbol);
    const [dailyById, lastById, quotes] = await Promise.all([
      this.repository.findDailyCloses(ids, addDays(firstDate, -FX_MAX_AGE_DAYS), today),
      this.repository.findLastCloses(ids),
      this.quotes.readMany(trackedSymbols),
    ]);

    const daily: Partial<Record<FxPair, FxClose[]>> = {};
    const current: Partial<Record<FxPair, FxCurrentRate>> = {};
    for (const pair of pairs) {
      if (!isFxPair(pair.symbol)) continue;
      daily[pair.symbol] = dailyById.get(pair.id) ?? [];

      const quote = pair.isTracked ? quotes.get(pair.symbol) : undefined;
      const last = lastById.get(pair.id);
      if (quote !== undefined) {
        current[pair.symbol] = { rate: quote.price, at: quote.updatedAt, source: 'quote' };
      } else if (last !== undefined) {
        current[pair.symbol] = { rate: last.close, at: last.time.toISOString(), source: 'daily' };
      }
    }
    return createFxTable({ daily, current });
  }
}

function isFxPair(symbol: string): symbol is FxPair {
  return (FX_PAIRS as readonly string[]).includes(symbol);
}
