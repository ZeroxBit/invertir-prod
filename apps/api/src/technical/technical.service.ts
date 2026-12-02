import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { supportsIntraday } from '@invertir/market-data';
import {
  TECHNICAL_DEFAULT_TIMEFRAME,
  TECHNICAL_MAX_CANDLES,
  TECHNICAL_TIMEFRAMES,
  isIntraday,
  type TechnicalAnalysis,
  type TechnicalSummaryItem,
  type TechnicalSummaryResponse,
  type TechnicalTimeframe,
} from '@invertir/shared';

import { CLOCK, type Clock } from '../common/clock';
import { TtlCache } from '../common/ttl-cache';
import { planCandles } from '../instruments/candle-plan';
import { InstrumentsRepository } from '../instruments/instruments.repository';
import { DAILY_ONLY_ERROR } from '../instruments/instruments.service';
import type { InstrumentRecord } from '../instruments/instruments.types';
import { analyzeCandles, emptyAnalysis } from './analysis';

/** Vida en caché de un análisis técnico. */
export const TECHNICAL_CACHE_TTL_MS = 60_000;

/** Número máximo de análisis (símbolo e intervalo) en caché. */
export const TECHNICAL_CACHE_MAX_ENTRIES = 500;

/**
 * Análisis técnico bajo demanda. Se calcula en la API (no en el worker) a partir de las velas de
 * cada temporalidad y se guarda en una caché en memoria por `(símbolo, intervalo)` con vida de
 * 60 s y tamaño acotado. Dos peticiones simultáneas del mismo análisis comparten un solo cálculo.
 */
@Injectable()
export class TechnicalService {
  private readonly cache: TtlCache<TechnicalAnalysis>;
  private readonly inFlight = new Map<string, Promise<TechnicalAnalysis>>();

  constructor(
    private readonly repository: InstrumentsRepository,
    @Inject(CLOCK) now: Clock,
  ) {
    this.cache = new TtlCache<TechnicalAnalysis>({
      ttlMs: TECHNICAL_CACHE_TTL_MS,
      maxEntries: TECHNICAL_CACHE_MAX_ENTRIES,
      now: () => now().getTime(),
    });
  }

  /**
   * Análisis técnico de una temporalidad. `symbol` ya viene normalizado y validado.
   *
   * @throws {NotFoundException} Si el instrumento no existe.
   * @throws {BadRequestException} Si la temporalidad es intradía y el instrumento solo tiene velas
   * diarias.
   */
  getAnalysis(
    symbol: string,
    interval: TechnicalTimeframe = TECHNICAL_DEFAULT_TIMEFRAME,
  ): Promise<TechnicalAnalysis> {
    return this.analysisOf(
      symbol,
      interval,
      memoize(() => this.requireInstrument(symbol)),
    );
  }

  /**
   * Señal global de cada temporalidad. Las intradía de un instrumento que solo tiene velas diarias
   * salen como no disponibles, sin consultar nada.
   *
   * @throws {NotFoundException} Si el instrumento no existe.
   */
  async getSummary(symbol: string): Promise<TechnicalSummaryResponse> {
    const instrument = memoize(() => this.requireInstrument(symbol));
    const intradayAvailable = supportsIntraday(symbol);

    const items = await Promise.all(
      TECHNICAL_TIMEFRAMES.map(async (interval): Promise<TechnicalSummaryItem> => {
        if (isIntraday(interval) && !intradayAvailable) {
          return { interval, available: false, overall: null };
        }
        const analysis = await this.analysisOf(symbol, interval, instrument);
        return {
          interval,
          available: analysis.available,
          overall: analysis.summary?.overall ?? null,
        };
      }),
    );
    return { symbol, items };
  }

  private analysisOf(
    symbol: string,
    interval: TechnicalTimeframe,
    instrument: () => Promise<InstrumentRecord>,
  ): Promise<TechnicalAnalysis> {
    const key = `${symbol}:${interval}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return Promise.resolve(cached);

    const running = this.inFlight.get(key);
    if (running !== undefined) return running;

    const computation = this.compute(instrument, interval)
      .then((analysis) => {
        this.cache.set(key, analysis);
        return analysis;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, computation);
    return computation;
  }

  private async compute(
    instrument: () => Promise<InstrumentRecord>,
    interval: TechnicalTimeframe,
  ): Promise<TechnicalAnalysis> {
    const record = await instrument();
    if (isIntraday(interval) && !supportsIntraday(record.symbol)) {
      throw new BadRequestException(DAILY_ONLY_ERROR);
    }
    const candles = await this.repository.findCandles({
      instrumentId: record.id,
      plan: planCandles(interval, record.type, supportsIntraday(record.symbol)),
      limit: TECHNICAL_MAX_CANDLES,
    });
    return candles.length === 0
      ? emptyAnalysis(record.symbol, interval)
      : analyzeCandles(record.symbol, interval, candles);
  }

  private async requireInstrument(symbol: string): Promise<InstrumentRecord> {
    const record = await this.repository.findBySymbol(symbol);
    if (record === null) {
      throw new NotFoundException(`No existe el instrumento ${symbol}`);
    }
    return record;
  }
}

/** Ejecuta `load` la primera vez y reutiliza su resultado (la misma promesa) en las siguientes. */
function memoize<T>(load: () => Promise<T>): () => Promise<T> {
  let promise: Promise<T> | undefined;
  return () => (promise ??= load());
}
