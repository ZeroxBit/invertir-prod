import { isFundamentalsError } from '@invertir/fundamentals';
import { NEWS_RETENTION_DAYS, newsScopeFor, type NewsStatus } from '@invertir/shared';

import { redactSecrets } from '../common/redact';
import type { NewsLoadData } from '../constants';
import { describeError } from '../jobs/errors';
import type { JobLogger } from '../jobs/types';
import { prepareNews } from './articles';
import { fetchWithEmptyRetry, realSleep } from './empty-retry';
import { MSG_NO_COMPANY_NEWS, MSG_NO_KEY, finalFailureFor, isRetryable } from './messages';
import type { NewsSource } from './sources';
import { isPending, type InstrumentRef, type NewsStore } from './store';

const DAY_MS = 86_400_000;

/** Intento en curso de un job de BullMQ. */
export interface AttemptInfo {
  /** Número de intento, desde 1. */
  attempt: number;
  /** Intentos máximos del job. */
  attempts: number;
}

/** Resultado de una descarga, para el resumen del log. */
export interface NewsLoadOutcome {
  symbol: string;
  /** Estado en que queda el valor, o `skipped` si no había nada que hacer. */
  status: NewsStatus | 'skipped';
  /** Noticias recibidas de Finnhub y válidas. */
  received: number;
  /** Noticias nuevas en la BD. */
  inserted: number;
  /** Motivo, si no hay noticias o no se hizo nada. */
  detail?: string;
}

/** Dependencias de {@link NewsLoader}. */
export interface NewsLoaderDeps {
  store: NewsStore;
  /** `null` si falta `FINNHUB_API_KEY`: las solicitudes terminan en `unavailable` sin salir a la red. */
  source: NewsSource | null;
  logger: JobLogger;
  now: () => Date;
  /** Espera entre las dos preguntas ante una lista vacía; sustituible en los tests. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Texto de un error apto para el log: el código y el mensaje, sin claves ni direcciones (una URL
 * puede llevar datos en la query y el texto de un error de la BD, el contenido de una fila).
 */
export function describeNewsError(error: unknown): string {
  const text = isFundamentalsError(error)
    ? `${error.code}: ${redactSecrets(error.message)}`
    : describeError(error);
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '(url)');
}

/**
 * Descarga las noticias de UN valor. La BD es la fuente de verdad (`news_status`): la API pide la
 * descarga (`requested_at`) y el worker la hace.
 *
 * 1. Si la pidió la API (`request`), solo se hace si sigue pendiente (`requested_at` no nulo): un aviso
 *    repetido no vuelve a descargar. La recuperación de un `loading` atascado (`recovery`) siempre.
 * 2. Sin clave de Finnhub, o si el valor no tiene noticias propias (cripto, divisas, valores de
 *    Europa...), queda `unavailable` sin salir a la red.
 * 3. `status = loading` salvo que ya esté en `ready`: entonces sigue en `ready` mientras se refresca.
 * 4. Pide desde hace {@link NEWS_RETENTION_DAYS} días hasta mañana (UTC). Una lista vacía no se cree
 *    a la primera: se espera 2 s y se pregunta otra vez; si sigue vacía se acepta (sin borrar nada).
 * 5. Guarda en UNA transacción las noticias y sus enlaces y deja `ready`, `message = null` y
 *    `fetched_at = ahora`. Cero noticias también es `ready`. `requested_at` pasa a nulo solo si no es
 *    posterior al inicio de la descarga: una solicitud que llegó entretanto queda pendiente.
 * 6. Un fallo transitorio se relanza mientras queden intentos (BullMQ reintenta con espera corta). El
 *    definitivo deja `unavailable` (`plan` y `bad_request`) o `error` (`auth` y el resto) con un
 *    mensaje para el usuario, nunca con el texto del proveedor, y conserva el `fetched_at` anterior.
 */
export class NewsLoader {
  constructor(private readonly deps: NewsLoaderDeps) {}

  async load(data: NewsLoadData, attempt: AttemptInfo): Promise<NewsLoadOutcome> {
    const started = performance.now();
    const outcome = await this.run(data, attempt);
    this.logOutcome(outcome, performance.now() - started);
    return outcome;
  }

  private async run(data: NewsLoadData, attempt: AttemptInfo): Promise<NewsLoadOutcome> {
    const { store, source, now } = this.deps;
    const symbol = data.symbol;
    const startedAt = now();
    const skipped = (detail: string): NewsLoadOutcome => ({
      symbol,
      status: 'skipped',
      received: 0,
      inserted: 0,
      detail,
    });

    const instrument = await store.findInstrument(symbol);
    if (!instrument || !instrument.isActive) return skipped('el valor no existe o está inactivo');
    const status = await store.getStatus(instrument.id);

    // Un aviso repetido (o una solicitud que ya se atendió) no vuelve a descargar.
    if (data.trigger === 'request' && !isPending(status)) {
      return skipped('no hay una solicitud pendiente');
    }
    if (!source) return this.closeWithoutData(instrument, startedAt, 'unavailable', MSG_NO_KEY);
    if (newsScopeFor(instrument).kind !== 'company') {
      return this.closeWithoutData(instrument, startedAt, 'unavailable', MSG_NO_COMPANY_NEWS);
    }

    await store.markLoading(instrument.id, now());
    try {
      return await this.download(instrument, source, startedAt);
    } catch (error) {
      return this.handleFailure(instrument, error, attempt, startedAt);
    }
  }

  private async download(
    instrument: InstrumentRef,
    source: NewsSource,
    startedAt: Date,
  ): Promise<NewsLoadOutcome> {
    const { store, logger, now } = this.deps;
    const sleep = this.deps.sleep ?? realSleep;
    const range = {
      from: new Date(startedAt.getTime() - NEWS_RETENTION_DAYS * DAY_MS),
      to: new Date(startedAt.getTime() + DAY_MS),
    };
    const raw = await fetchWithEmptyRetry(
      () => source.getCompanyNews(instrument.symbol, range),
      sleep,
    );
    const prepared = prepareNews(raw, range.from);
    if (prepared.invalid > 0) {
      logger.warn(
        `${instrument.symbol}: se descartan ${prepared.invalid} noticias que no cumplen las reglas de la BD`,
      );
    }
    const saved = await store.saveCompanyNews({
      instrumentId: instrument.id,
      articles: prepared.articles,
      startedAt,
      now: now(),
    });
    if (saved.rejected > 0) {
      logger.warn(`${instrument.symbol}: la BD descartó ${saved.rejected} noticias por sus reglas`);
    }
    return {
      symbol: instrument.symbol,
      status: 'ready',
      received: prepared.articles.length,
      inserted: saved.inserted,
      ...(prepared.articles.length === 0 ? { detail: 'sin noticias' } : {}),
    };
  }

  /**
   * Un error al descargar: si es transitorio y quedan intentos, se relanza para que BullMQ reintente
   * con espera corta; si no, el valor queda en `unavailable` o `error` con un mensaje para el usuario.
   */
  private async handleFailure(
    instrument: InstrumentRef,
    error: unknown,
    attempt: AttemptInfo,
    startedAt: Date,
  ): Promise<NewsLoadOutcome> {
    const { logger } = this.deps;
    const lastAttempt = attempt.attempt >= attempt.attempts;
    if (isRetryable(error) && !lastAttempt) {
      logger.warn(
        `${instrument.symbol}: la descarga de noticias falló (intento ${attempt.attempt} de ` +
          `${attempt.attempts}, se reintentará): ${describeNewsError(error)}`,
      );
      throw error;
    }
    logger.warn(`${instrument.symbol}: la descarga de noticias falló: ${describeNewsError(error)}`);
    const failure = finalFailureFor(error);
    return this.closeWithoutData(instrument, startedAt, failure.status, failure.message);
  }

  /** Cierra la descarga sin datos nuevos y conserva `fetched_at`. */
  private async closeWithoutData(
    instrument: InstrumentRef,
    startedAt: Date,
    status: 'unavailable' | 'error',
    message: string,
  ): Promise<NewsLoadOutcome> {
    await this.deps.store.closeCompany(instrument.id, {
      status,
      message,
      now: this.deps.now(),
      startedAt,
    });
    return { symbol: instrument.symbol, status, received: 0, inserted: 0, detail: message };
  }

  private logOutcome(outcome: NewsLoadOutcome, durationMs: number): void {
    const seconds = (durationMs / 1000).toFixed(2);
    const { logger } = this.deps;
    if (outcome.status === 'skipped') {
      // Un aviso repetido es lo normal (la API y la recogida de cada minuto coinciden): sin ruido.
      return;
    }
    if (outcome.status === 'ready') {
      logger.log(
        `${outcome.symbol}: ${outcome.received} noticias, ${outcome.inserted} nuevas, ${seconds} s` +
          (outcome.detail ? ` (${outcome.detail})` : ''),
      );
    } else {
      logger.log(`${outcome.symbol}: noticias ${outcome.status} (${outcome.detail}), ${seconds} s`);
    }
  }
}
