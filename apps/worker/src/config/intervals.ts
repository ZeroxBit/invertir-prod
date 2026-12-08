import {
  DEFAULT_CREDITS_PER_DAY,
  DEFAULT_CREDITS_PER_MINUTE,
  isIrishListed,
} from '@invertir/market-data';

import { estimateTwelveDataBudget, type BudgetEstimate } from './budget';

/** Intervalos de sondeo de cotizaciones que puede elegir el worker, en segundos (de menor a mayor). */
export const QUOTE_INTERVAL_LADDER: readonly number[] = [900, 1200, 1800, 2700, 3600, 5400, 7200];

/** Intervalos de sincronización de velas de 1 minuto que puede elegir el worker, en segundos. */
export const INTRADAY_INTERVAL_LADDER: readonly number[] = [3600, 7200, 10_800, 21_600];

/** Fracción del cupo diario de créditos que no debe superar la estimación (deja margen a los reintentos). */
export const BUDGET_SHARE = 0.9;

/** Límites del plan de Twelve Data. */
export interface CreditLimits {
  creditsPerMinute: number;
  creditsPerDay: number;
}

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value?.trim());
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/** Límites de créditos de `TWELVE_DATA_CREDITS_PER_MINUTE` y `_PER_DAY` (8 y 800 por defecto). */
export function readCreditLimits(env: Readonly<Record<string, string | undefined>>): CreditLimits {
  return {
    creditsPerMinute: positiveInt(env.TWELVE_DATA_CREDITS_PER_MINUTE, DEFAULT_CREDITS_PER_MINUTE),
    creditsPerDay: positiveInt(env.TWELVE_DATA_CREDITS_PER_DAY, DEFAULT_CREDITS_PER_DAY),
  };
}

/** Entrada de {@link chooseIntervals}. */
export interface ChooseIntervalsInput extends CreditLimits {
  /** Símbolos seguidos (los ETF irlandeses no cuentan: no gastan créditos de Twelve Data). */
  symbols: readonly string[];
  /** Pares de divisas solo con vela diaria: 1 crédito al día cada uno, sin depender de los intervalos. */
  dailyOnlySymbols?: readonly string[];
  /** Intervalo mínimo de cotizaciones: `QUOTE_POLL_INTERVAL_SECONDS` o 900 por defecto. */
  minQuoteSeconds: number;
  /** Intervalo mínimo del intradía: `INTRADAY_SYNC_INTERVAL_SECONDS` o 3600 por defecto. */
  minIntradaySeconds: number;
}

/** Resultado de {@link chooseIntervals}. */
export interface ChosenIntervals {
  quoteSeconds: number;
  intradaySeconds: number;
  /** Estimación del gasto diario con esos intervalos. */
  estimate: BudgetEstimate;
  /** Créditos diarios como mucho (el 90 % del cupo). */
  budget: number;
  /** `false` si ni con los intervalos máximos cabe en el presupuesto. */
  fits: boolean;
}

/** Valores candidatos: el mínimo pedido y, por encima de él, los peldaños de la escalera. */
function candidates(minimum: number, ladder: readonly number[]): number[] {
  return [minimum, ...ladder.filter((step) => step > minimum)];
}

/**
 * Elige los intervalos de sondeo de cotizaciones y de intradía según el presupuesto de créditos de
 * Twelve Data: los MÁS CORTOS de sus escalas ({@link QUOTE_INTERVAL_LADDER} e
 * {@link INTRADAY_INTERVAL_LADDER}) con los que la estimación diaria (incluidas las pasadas finales
 * tras el cierre) no pasa del 90 % del cupo diario.
 *
 * - Los valores explícitos de `QUOTE_POLL_INTERVAL_SECONDS` e `INTRADAY_SYNC_INTERVAL_SECONDS` son el
 *   MÍNIMO: se respetan si caben y se suben si no.
 * - Se alarga primero el sondeo de cotizaciones, que es lo que más créditos gasta (cada peldaño
 *   ahorra más que alargar el intradía, que además deja las velas muy atrasadas), con el intradía en
 *   su mínimo. Solo si ni con el último peldaño de las cotizaciones cabe, se alarga el intradía.
 *   Así, añadir seguidos nunca acorta un intervalo.
 * - Si ni con los dos máximos cabe, devuelve los máximos con `fits: false`.
 */
export function chooseIntervals(input: ChooseIntervalsInput): ChosenIntervals {
  const budget = input.creditsPerDay * BUDGET_SHARE;
  const quoteCandidates = candidates(input.minQuoteSeconds, QUOTE_INTERVAL_LADDER);
  const intradayCandidates = candidates(input.minIntradaySeconds, INTRADAY_INTERVAL_LADDER);
  const estimate = (quoteSeconds: number, intradaySeconds: number) =>
    estimateTwelveDataBudget({
      symbols: input.symbols,
      dailyOnlySymbols: input.dailyOnlySymbols ?? [],
      quotePollIntervalSeconds: quoteSeconds,
      intradaySyncIntervalSeconds: intradaySeconds,
      creditsPerMinute: input.creditsPerMinute,
      creditsPerDay: input.creditsPerDay,
    });

  const minIntraday = intradayCandidates[0] as number;
  const maxQuote = quoteCandidates[quoteCandidates.length - 1] as number;
  // Primero las cotizaciones, con el intradía en su mínimo; después, con las cotizaciones en su máximo, el intradía.
  const path: Array<[number, number]> = [
    ...quoteCandidates.map((quoteSeconds): [number, number] => [quoteSeconds, minIntraday]),
    ...intradayCandidates
      .slice(1)
      .map((intradaySeconds): [number, number] => [maxQuote, intradaySeconds]),
  ];
  for (const [quoteSeconds, intradaySeconds] of path) {
    const result = estimate(quoteSeconds, intradaySeconds);
    if (result.total <= budget) {
      return { quoteSeconds, intradaySeconds, estimate: result, budget, fits: true };
    }
  }

  const [quoteSeconds, intradaySeconds] = path[path.length - 1] as [number, number];
  return {
    quoteSeconds,
    intradaySeconds,
    estimate: estimate(quoteSeconds, intradaySeconds),
    budget,
    fits: false,
  };
}

/** Símbolos que gastan créditos de Twelve Data (todos menos los ETF irlandeses). */
export function twelveDataSymbols(symbols: readonly string[]): string[] {
  return symbols.filter((symbol) => !isIrishListed(symbol));
}
