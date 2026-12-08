import { isIrishListed, type MarketDataProvider } from '@invertir/market-data';

import type { JobData } from '../../constants';
import type { InstrumentStore, QuoteStore, TrackedInstrument } from '../../db/ports';
import {
  isMarketOpen,
  lastMarketClose,
  marketKindOf,
  needsFinalQuotePass,
} from '../../market/market-hours';
import type { QuoteSink } from '../quote-sink';
import type { HandlerContext, JobHandler, JobSummary } from '../types';

/** Dependencias de {@link QuotesPollHandler}. */
export interface QuotesPollDeps extends HandlerContext {
  provider: MarketDataProvider;
  instruments: InstrumentStore;
  /** Para saber cuándo se guardó la última cotización de cada símbolo (pasada final y arranque). */
  quotes: QuoteStore;
  sink: QuoteSink;
  /**
   * Antigüedad (segundos) a partir de la cual una cotización está «vieja» en el sondeo puntual
   * (`staleOnly`): el intervalo de sondeo vigente (puede cambiar con el seguimiento).
   */
  getStaleAfterSeconds: () => number;
}

/**
 * `quotes-poll`: cotizaciones de los símbolos seguidos cuyo mercado está abierto, más una pasada con
 * el mercado cerrado (ver `needsFinalQuotePass`).
 *
 * - Acciones y ETF de EE.UU. en sesión regular NYSE, divisas de lunes a viernes (UTC) y cripto
 *   siempre.
 * - Con el mercado cerrado, UNA pasada por cierre: de las acciones y ETF seguidos cuya última
 *   cotización es anterior al cierre (para que la guardada sea la de cierre) y de los seguidos sin
 *   ninguna cotización guardada, sean acciones, ETF o divisas (un símbolo recién seguido, o tras
 *   `market-data:reset`, con la bolsa cerrada: sin ella no tendría precio hasta la apertura). Va en la
 *   misma llamada que el resto (el proveedor agrupa los símbolos) y cuesta 1 crédito por símbolo y
 *   cierre; no se repite en cada sondeo aunque el proveedor no devuelva la cotización.
 * - Los ETF irlandeses NUNCA entran aquí: van por Alpha Vantage (25 peticiones al día) y se
 *   consultan una vez al día en `daily-sync`.
 * - Una sola llamada `getQuotes` con todos los símbolos (el proveedor los agrupa), y cada
 *   cotización va a Redis (`SET` y `PUBLISH`) y a `quotes_latest`.
 * - Con `staleOnly` (el sondeo puntual que se encola al terminar el arranque) solo se piden los
 *   símbolos sin cotización guardada o con una más antigua que `QUOTE_POLL_INTERVAL_SECONDS`. Así
 *   hay cotizaciones nada más arrancar, sin esperar un intervalo entero (15 minutos con un
 *   proveedor real), y los reinicios seguidos (`--watch`) no gastan créditos de más.
 */
export class QuotesPollHandler implements JobHandler {
  /** Cierre (ms Unix) para el que ya se hizo la pasada final de cada símbolo (en memoria). */
  private readonly finalPassDone = new Map<string, number>();

  constructor(private readonly deps: QuotesPollDeps) {}

  async run(data: JobData = {}): Promise<JobSummary> {
    const { provider, instruments, sink, logger } = this.deps;
    const at = this.deps.now();

    const tracked = (await instruments.listTracked()).filter(
      (instrument) => !isIrishListed(instrument.symbol),
    );
    const finalPass = await this.dueForFinalPass(tracked, at);
    const finalPassSymbols = new Set(finalPass.map((instrument) => instrument.symbol));
    let due = tracked.filter(
      (instrument) =>
        isMarketOpen(marketKindOf(instrument.type), at) || finalPassSymbols.has(instrument.symbol),
    );
    if (due.length === 0) {
      return { symbols: 0, rows: 0, failures: 0, detail: 'ningún mercado abierto' };
    }
    if (data.staleOnly === true) {
      due = await this.onlyStale(due, at);
      if (due.length === 0) {
        return { symbols: 0, rows: 0, failures: 0, detail: 'las cotizaciones están al día' };
      }
    }

    const idBySymbol = new Map(due.map((instrument) => [instrument.symbol, instrument.id]));
    const quotes = (await provider.getQuotes([...idBySymbol.keys()])).filter((quote) =>
      idBySymbol.has(quote.symbol),
    );
    const written = await sink.write(quotes, idBySymbol);
    this.markFinalPassDone(
      finalPass.filter((instrument) => idBySymbol.has(instrument.symbol)),
      at,
    );

    if (quotes.length < due.length) {
      const received = new Set(quotes.map((quote) => quote.symbol));
      const missing = due.filter((instrument) => !received.has(instrument.symbol));
      logger.warn(
        `quotes-poll: el proveedor no devolvió ${missing.length} de ${due.length} cotizaciones ` +
          `(${missing.map((instrument) => instrument.symbol).join(', ')})`,
      );
    }
    const summary: JobSummary = {
      symbols: due.length,
      rows: written,
      failures: due.length - quotes.length,
    };
    const finalPassPolled = finalPass.filter((instrument) => idBySymbol.has(instrument.symbol));
    if (finalPassPolled.length > 0) {
      summary.detail = `pasada final tras el cierre de ${finalPassPolled.length} símbolo(s)`;
    }
    return summary;
  }

  /** Los símbolos sin cotización guardada o con una más antigua que `staleAfterSeconds`. */
  private async onlyStale(
    due: readonly TrackedInstrument[],
    at: Date,
  ): Promise<TrackedInstrument[]> {
    const writtenAt = await this.deps.quotes.writtenAt(due.map((instrument) => instrument.id));
    const limitMs = this.deps.getStaleAfterSeconds() * 1000;
    return due.filter((instrument) => {
      const written = writtenAt.get(instrument.id);
      return written === undefined || at.getTime() - written.getTime() > limitMs;
    });
  }

  /** Los seguidos a los que les toca la pasada final (mercado cerrado y sin pasada para este cierre). */
  private async dueForFinalPass(
    tracked: readonly TrackedInstrument[],
    at: Date,
  ): Promise<TrackedInstrument[]> {
    // Con el mercado abierto (o sin cierre, la cripto) no hay pasada final: se evita consultar la BD en
    // cada sondeo.
    const candidates = tracked.filter((instrument) => {
      const kind = marketKindOf(instrument.type);
      return kind !== 'crypto' && !isMarketOpen(kind, at);
    });
    if (candidates.length === 0) return [];

    const lastWritten = await this.deps.quotes.writtenAt(
      candidates.map((instrument) => instrument.id),
    );
    return candidates.filter((instrument) =>
      needsFinalQuotePass({
        kind: marketKindOf(instrument.type),
        lastWritten: lastWritten.get(instrument.id) ?? null,
        at,
        finalPassDoneFor: this.finalPassDone.get(instrument.symbol),
      }),
    );
  }

  /**
   * Marca la pasada final como hecha para el cierre vigente de cada símbolo (el de su mercado), aunque el proveedor no devolviera
   * alguna cotización: es UNA pasada, no se repite en cada sondeo gastando créditos (el aviso de
   * las que faltan ya queda en el log). Si el proveedor falla del todo, `getQuotes` lanza antes de
   * llegar aquí y la pasada se reintenta en el siguiente sondeo.
   */
  private markFinalPassDone(finalPass: readonly TrackedInstrument[], at: Date): void {
    for (const instrument of finalPass) {
      const close = lastMarketClose(marketKindOf(instrument.type), at);
      if (close !== undefined) this.finalPassDone.set(instrument.symbol, close.getTime());
    }
  }
}
