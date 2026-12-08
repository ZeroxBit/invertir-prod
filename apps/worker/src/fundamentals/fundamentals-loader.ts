import {
  alignEarningsToQuarters,
  normalizeFacts,
  parseSubmissions,
  type NormalizedFinancials,
} from '@invertir/fundamentals';
import {
  supportsFundamentals,
  type CompanyProfile,
  type EarningsReport,
  type FinancialStatementRow,
  type FundamentalsStatus,
} from '@invertir/shared';

import {
  FUNDAMENTALS_ANNUAL_LIMIT,
  FUNDAMENTALS_QUARTER_LIMIT,
  type FundamentalsLoadData,
} from '../constants';
import { describeError } from '../jobs/errors';
import type { JobLogger } from '../jobs/types';
import {
  MSG_NOT_CONFIGURED,
  MSG_NOT_IN_SEC,
  MSG_NOT_STOCK,
  isRetryable,
  userMessageFor,
} from './messages';
import type { FinnhubSource, SecSource } from './sources';
import { isPending, type FundamentalsStore, type InstrumentRef, type ProfilePatch } from './store';

/** Intento en curso de un job de BullMQ. */
export interface AttemptInfo {
  /** Número de intento, desde 1. */
  attempt: number;
  /** Intentos máximos del job. */
  attempts: number;
}

/** Resultado de una carga, para el resumen del log. */
export interface LoadOutcome {
  symbol: string;
  /** Estado en que queda la acción, o `skipped` si no había nada que hacer. */
  status: FundamentalsStatus | 'skipped';
  /** Ejercicios guardados. */
  annual: number;
  /** Trimestres guardados. */
  quarters: number;
  /** Partidas de Finnhub guardadas (perfil, métricas, resultados, próxima fecha y recomendaciones). */
  finnhubItems: number;
  /** Motivo, si no hay datos o no se hizo nada. */
  detail?: string;
  /** `true` si el refresco no pudo traer datos y se conservaron los anteriores (`ready`). */
  kept?: boolean;
}

/** Dependencias de {@link FundamentalsLoader}. */
export interface FundamentalsLoaderDeps {
  store: FundamentalsStore;
  /** `null` si falta `SEC_USER_AGENT`: las solicitudes terminan en `unavailable`. */
  sec: SecSource | null;
  /** `null` si falta `FINNHUB_API_KEY`: la parte de Finnhub se omite sin error. */
  finnhub: FinnhubSource | null;
  logger: JobLogger;
  now: () => Date;
  /** Normalizador de hechos; sustituible en los tests. */
  normalize?: typeof normalizeFacts;
}

/** Resultado de la parte de Finnhub. */
interface FinnhubResult {
  items: number;
}

/**
 * Carga los fundamentales de UNA acción. La BD es la fuente de verdad (`fundamentals_status`); la
 * API pide la carga y el worker la hace.
 *
 * 1. Si la pidió la API (`request`), solo se hace si sigue pendiente (un aviso repetido no recarga).
 * 2. `status = loading` solo si no había datos; con `ready` se deja, para que la API siga sirviendo
 *    lo anterior mientras se refresca.
 * 3. SEC: ticker → CIK, hechos (con predecesores) y ficha → estados normalizados. Se guardan en UNA
 *    transacción los últimos 12 ejercicios y 24 trimestres (reemplazando los anteriores), el perfil
 *    y `last_filed_at`, y la acción queda `ready`.
 * 4. Finnhub, después y tolerante a fallos: si falla, los fundamentales de la SEC quedan `ready`.
 * 5. Al terminar SIEMPRE se escribe `sec_fetched_at`, también si acaba en `unavailable` o `error`.
 *
 * Excepción: un REFRESCO de una acción que ya tenía datos (`ready`) que falla (reintentos agotados
 * o error no reintentable) o que devuelve `unavailable` de forma inesperada NO cambia el estado ni
 * borra nada: se conservan `ready`, los datos y `sec_fetched_at`, se pone `requested_at = NULL` para
 * que no cuente como solicitud pendiente y se registra el fallo. La API verá los datos caducados y
 * los volverá a pedir en la siguiente visita. `error` queda para las acciones que nunca tuvieron datos.
 */
export class FundamentalsLoader {
  constructor(private readonly deps: FundamentalsLoaderDeps) {}

  async load(data: FundamentalsLoadData, attempt: AttemptInfo): Promise<LoadOutcome> {
    const started = performance.now();
    const outcome = await this.run(data, attempt);
    this.logOutcome(outcome, performance.now() - started);
    return outcome;
  }

  private async run(data: FundamentalsLoadData, attempt: AttemptInfo): Promise<LoadOutcome> {
    const { store, sec, now } = this.deps;
    const symbol = data.symbol;
    const skipped = (detail: string): LoadOutcome => ({
      symbol,
      status: 'skipped',
      annual: 0,
      quarters: 0,
      finnhubItems: 0,
      detail,
    });

    const instrument = await store.findInstrument(symbol);
    if (!instrument || !instrument.isActive) return skipped('la acción no existe o está inactiva');
    const status = await store.getStatus(instrument.id);

    // Un aviso repetido (o una solicitud que ya se atendió) no recarga nada.
    if (data.trigger === 'request' && !isPending(status)) {
      return skipped('no hay una solicitud pendiente');
    }
    if (data.trigger === 'finnhub') return this.refreshFinnhubOnly(instrument, status?.status);

    if (!supportsFundamentals(instrument.type)) {
      return this.finishWithout(instrument, 'unavailable', MSG_NOT_STOCK);
    }
    const hadData = status?.status === 'ready';
    if (!sec) return this.closeWithoutData(instrument, 'unavailable', MSG_NOT_CONFIGURED, hadData);

    // Con datos (`ready`) se deja el estado: la API sigue sirviendo lo anterior mientras se refresca.
    if (!hadData) await store.markLoading(instrument.id, now());

    try {
      return await this.loadFromSec(instrument, sec, hadData);
    } catch (error) {
      return this.handleFailure(instrument, error, attempt, hadData);
    }
  }

  private async loadFromSec(
    instrument: InstrumentRef,
    sec: SecSource,
    hadData: boolean,
  ): Promise<LoadOutcome> {
    const { store, now } = this.deps;
    const normalize = this.deps.normalize ?? normalizeFacts;

    const company = await sec.getCompanyData(instrument.symbol);
    if (!company) return this.closeWithoutData(instrument, 'unavailable', MSG_NOT_IN_SEC, hadData);

    // `facts` trae los hechos del CIK actual y los de sus predecesores (XOM): `normalizeFacts` los fusiona.
    const normalized: NormalizedFinancials = normalize(company.facts);
    if (normalized.unavailable) {
      return this.closeWithoutData(
        instrument,
        'unavailable',
        normalized.unavailable.reason,
        hadData,
      );
    }

    const info = parseSubmissions(company.submissions);
    const profile: CompanyProfile = info?.profile ?? { cik: company.cik, legalName: company.title };
    // Los ejercicios y trimestres vienen del más reciente al más antiguo: se guardan los últimos.
    const annual = normalized.annual.slice(0, FUNDAMENTALS_ANNUAL_LIMIT);
    const quarter = normalized.quarter.slice(0, FUNDAMENTALS_QUARTER_LIMIT);
    const lastFiled = normalized.lastFiledAt ?? info?.latestFiling?.filingDate;

    await store.saveSec({
      instrumentId: instrument.id,
      annual,
      quarter,
      profile,
      lastFiledAt: lastFiled ? new Date(lastFiled) : null,
      now: now(),
    });

    const finnhub = await this.refreshFinnhub(instrument, quarter);
    return {
      symbol: instrument.symbol,
      status: 'ready',
      annual: annual.length,
      quarters: quarter.length,
      finnhubItems: finnhub.items,
    };
  }

  /** Solo la parte de Finnhub de una acción que ya tiene datos de la SEC (refresco diario). */
  private async refreshFinnhubOnly(
    instrument: InstrumentRef,
    status: FundamentalsStatus | undefined,
  ): Promise<LoadOutcome> {
    const base = { symbol: instrument.symbol, annual: 0, quarters: 0 };
    if (!this.deps.finnhub) {
      return { ...base, status: 'skipped', finnhubItems: 0, detail: 'sin FINNHUB_API_KEY' };
    }
    if (status !== 'ready') {
      return {
        ...base,
        status: 'skipped',
        finnhubItems: 0,
        detail: 'todavía no hay datos de la SEC',
      };
    }
    const quarters = await this.deps.store.loadQuarterRows(instrument.id);
    const result = await this.refreshFinnhub(instrument, quarters);
    return { ...base, status: 'ready', finnhubItems: result.items, detail: 'solo Finnhub' };
  }

  /**
   * Perfil, métricas, resultados (alineados con los trimestres de la SEC), próxima fecha y
   * recomendaciones de Finnhub. Nunca lanza: cada llamada falla por separado y se registra; los
   * fundamentales de la SEC no dependen de esto.
   */
  private async refreshFinnhub(
    instrument: InstrumentRef,
    quarters: readonly FinancialStatementRow[],
  ): Promise<FinnhubResult> {
    const { finnhub, store, now } = this.deps;
    if (!finnhub) return { items: 0 };
    const symbol = instrument.symbol;

    const profile = await this.tolerant(symbol, 'perfil', () => finnhub.getProfile(symbol));
    const metrics = await this.tolerant(symbol, 'métricas', () => finnhub.getMetrics(symbol));
    const history = await this.tolerant(symbol, 'resultados', () =>
      finnhub.getEarningsHistory(symbol),
    );
    const next = await this.tolerant(symbol, 'próximos resultados', () =>
      finnhub.getNextEarnings(symbol),
    );
    const recommendations = await this.tolerant(symbol, 'recomendaciones', () =>
      finnhub.getRecommendations(symbol),
    );

    const patch: ProfilePatch = {};
    const industry = profile.value?.industry;
    if (industry !== undefined) patch.industry = industry;
    const website = profile.value?.website;
    if (website !== undefined) patch.website = website;
    const ipoDate = profile.value?.ipoDate;
    if (ipoDate !== undefined) patch.ipoDate = ipoDate;
    const shares = profile.value?.sharesOutstanding ?? metrics.value?.sharesOutstanding;
    if (shares !== undefined) patch.sharesOutstanding = shares;
    const marketCap = profile.value?.marketCap ?? metrics.value?.marketCap;
    if (marketCap !== undefined) patch.marketCap = marketCap;
    const beta = metrics.value?.beta;
    if (beta !== undefined) patch.beta = beta;

    const earnings: EarningsReport[] = history.value
      ? alignEarningsToQuarters(history.value, quarters)
      : [];
    // Si Finnhub da como "próximo" un trimestre que ya está en el historial, manda el historial.
    const nextReport =
      next.ok &&
      next.value &&
      !earnings.some((row) => sameQuarter(row, next.value as EarningsReport))
        ? next.value
        : null;
    const trends = recommendations.value ?? [];

    const fetched = [profile, metrics, history, next, recommendations].some((part) => part.ok);
    if (fetched) {
      try {
        await store.saveFinnhub({
          instrumentId: instrument.id,
          profile: patch,
          earnings,
          next: next.ok ? nextReport : undefined,
          recommendations: trends,
          fetched,
          now: now(),
        });
      } catch (error) {
        // Tampoco un fallo al guardar esta parte debe tumbar los datos de la SEC ya guardados.
        this.deps.logger.warn(
          `${symbol}: no se pudo guardar lo de Finnhub: ${describeError(error)}`,
        );
        return { items: 0 };
      }
    }
    const items =
      (profile.value ? 1 : 0) +
      (metrics.value ? 1 : 0) +
      earnings.length +
      (nextReport ? 1 : 0) +
      trends.length;
    return { items };
  }

  /** Ejecuta una llamada de Finnhub; si falla, lo registra y sigue. */
  private async tolerant<T>(
    symbol: string,
    label: string,
    call: () => Promise<T>,
  ): Promise<{ ok: boolean; value: T | undefined }> {
    try {
      return { ok: true, value: await call() };
    } catch (error) {
      this.deps.logger.warn(`${symbol}: Finnhub (${label}) falló: ${describeError(error)}`);
      return { ok: false, value: undefined };
    }
  }

  /**
   * La carga no pudo traer datos. Si la acción NO tenía, queda `unavailable` o `error`; si YA los
   * tenía (`hadData`), se conservan: ver la nota de la clase.
   */
  private async closeWithoutData(
    instrument: InstrumentRef,
    status: 'unavailable' | 'error',
    message: string,
    hadData: boolean,
  ): Promise<LoadOutcome> {
    if (!hadData) return this.finishWithout(instrument, status, message);
    await this.deps.store.keepReady(instrument.id, this.deps.now());
    this.deps.logger.warn(
      `${instrument.symbol}: el refresco no pudo traer datos (${status}: ${message}); se conservan ` +
        'los datos anteriores',
    );
    return {
      symbol: instrument.symbol,
      status: 'ready',
      annual: 0,
      quarters: 0,
      finnhubItems: 0,
      detail: message,
      kept: true,
    };
  }

  /** Cierra la carga sin datos nuevos (`unavailable`): lo escribe y devuelve el resultado. */
  private async finishWithout(
    instrument: InstrumentRef,
    status: 'unavailable' | 'error',
    message: string,
  ): Promise<LoadOutcome> {
    await this.deps.store.finish(instrument.id, { status, message, now: this.deps.now() });
    return {
      symbol: instrument.symbol,
      status,
      annual: 0,
      quarters: 0,
      finnhubItems: 0,
      detail: message,
    };
  }

  /**
   * Un error al cargar de la SEC: si es transitorio y quedan intentos, se relanza para que BullMQ
   * reintente con backoff; si no, la acción queda en `error` con un mensaje para el usuario.
   */
  private async handleFailure(
    instrument: InstrumentRef,
    error: unknown,
    attempt: AttemptInfo,
    hadData: boolean,
  ): Promise<LoadOutcome> {
    const lastAttempt = attempt.attempt >= attempt.attempts;
    if (isRetryable(error) && !lastAttempt) {
      this.deps.logger.warn(
        `${instrument.symbol}: la carga falló (intento ${attempt.attempt} de ${attempt.attempts}, ` +
          `se reintentará): ${describeError(error)}`,
      );
      throw error;
    }
    this.deps.logger.error(`${instrument.symbol}: la carga falló: ${describeError(error)}`);
    return this.closeWithoutData(instrument, 'error', userMessageFor(error), hadData);
  }

  private logOutcome(outcome: LoadOutcome, durationMs: number): void {
    const seconds = (durationMs / 1000).toFixed(2);
    const { logger } = this.deps;
    if (outcome.status === 'skipped') {
      logger.debug(`${outcome.symbol}: sin carga (${outcome.detail}), ${seconds} s`);
    } else if (outcome.kept) {
      // El aviso con el motivo ya se registró al cerrar el refresco.
      logger.debug(
        `${outcome.symbol}: refresco sin cambios, se conservan los datos anteriores, ${seconds} s`,
      );
    } else if (outcome.status === 'ready') {
      logger.log(
        `${outcome.symbol} cargado: ${outcome.annual} años, ${outcome.quarters} trimestres, ` +
          `${outcome.finnhubItems} partidas de Finnhub, ${seconds} s` +
          (outcome.detail ? ` (${outcome.detail})` : ''),
      );
    } else {
      logger.log(`${outcome.symbol}: ${outcome.status} (${outcome.detail}), ${seconds} s`);
    }
  }
}

function sameQuarter(a: EarningsReport, b: EarningsReport): boolean {
  return a.fiscalYear === b.fiscalYear && a.fiscalQuarter === b.fiscalQuarter;
}
