import { closesNeeded, evaluateAlert, observeAlert, type DailyClose } from '@invertir/alerts';
import { quoteSessionDate } from '@invertir/market-data';
import {
  describeAlertCondition,
  type AlertNotificationData,
  type NotificationItem,
  type Quote,
} from '@invertir/shared';

import type { ActiveAlert, AlertEvaluationStore } from '../db/ports';
import { describeError } from '../jobs/errors';
import type { JobLogger } from '../jobs/types';
import type { NotificationPublisher } from './notification-publisher';

/** Dependencias de {@link AlertEvaluator}. */
export interface AlertEvaluatorDeps {
  store: AlertEvaluationStore;
  publisher: NotificationPublisher;
  /** `true` si los datos de mercado son del mock (`market_data_kind`): los avisos lo llevan marcado. */
  isSimulated: () => Promise<boolean>;
  now: () => Date;
  logger: JobLogger;
}

/** Lo que pasó en una pasada del evaluador. */
export interface EvaluationReport {
  /** Alertas evaluadas con una cotización nueva. */
  evaluated: number;
  /** Alertas disparadas en esta pasada. */
  triggered: number;
  /** Alertas que no se evaluaron: cotización repetida o más antigua que la última evaluada, o sin datos. */
  skipped: number;
  /** Alertas (o instrumentos) cuya evaluación falló; el resto siguió. */
  failed: number;
}

/**
 * Evalúa las alertas activas con cada cotización nueva. Es el ÚNICO punto del worker donde se evalúan:
 * lo llama `EvaluatingQuoteSink` justo después de escribir las cotizaciones, así que sirve para
 * `quotes-poll` y para la cotización diaria de los ETF irlandeses.
 *
 * Por cada cotización con alertas `active`:
 *
 * 1. se descartan las alertas cuya última evaluación es igual o posterior a la cotización (repetida
 *    o vieja): no se dispara dos veces ni retrocede el estado;
 * 2. se leen los cierres diarios guardados (UNA consulta por instrumento y solo si alguna de sus
 *    alertas los necesita: RSI y media móvil) y se evalúa con `@invertir/alerts`, que añade la
 *    cotización como sesión en curso. Una alerta que nunca se había observado (`lastEvaluatedAt` nulo:
 *    al crearla o reactivarla no había datos) usa su PRIMERA observación como la de la creación: si la
 *    condición no se cumple queda armada y, si ya se cumple, en espera; nunca se dispara con ella;
 * 3. se guarda `last_value` y `last_evaluated_at` (y el armado, si cambia) en una sola escritura;
 * 4. si se dispara, en UNA transacción la alerta pasa a `triggered` y se guarda el aviso. La
 *    actualización es condicional (ver `AlertEvaluationStore`), de modo que dos evaluadores a la vez,
 *    un reinicio o una edición del usuario entretanto no producen un segundo disparo ni uno con la
 *    condición vieja. Solo tras confirmar la transacción se publica el aviso en Redis; si Redis falla,
 *    el aviso ya está en la BD y solo se registra.
 *
 * Un fallo en una alerta (cierres mal formados, la BD...) se registra y no impide evaluar las demás.
 * {@link evaluate} nunca lanza.
 */
export class AlertEvaluator {
  constructor(private readonly deps: AlertEvaluatorDeps) {}

  /**
   * @param quotes Cotizaciones recién escritas.
   * @param idBySymbol Id del instrumento de cada símbolo.
   */
  async evaluate(
    quotes: readonly Quote[],
    idBySymbol: ReadonlyMap<string, number>,
  ): Promise<EvaluationReport> {
    const report: EvaluationReport = { evaluated: 0, triggered: 0, skipped: 0, failed: 0 };
    const { store, logger } = this.deps;
    try {
      const quoteById = new Map<number, Quote>();
      for (const quote of quotes) {
        const id = idBySymbol.get(quote.symbol);
        if (id !== undefined) quoteById.set(id, quote);
      }
      if (quoteById.size === 0) return report;

      const alerts = await store.listActive([...quoteById.keys()]);
      const byInstrument = new Map<number, ActiveAlert[]>();
      for (const alert of alerts) {
        byInstrument.set(alert.instrumentId, [
          ...(byInstrument.get(alert.instrumentId) ?? []),
          alert,
        ]);
      }
      for (const [instrumentId, instrumentAlerts] of byInstrument) {
        const quote = quoteById.get(instrumentId) as Quote;
        await this.evaluateInstrument(quote, instrumentAlerts, report);
      }
    } catch (error) {
      report.failed++;
      logger.warn(`No se pudieron evaluar las alertas: ${describeError(error)}`);
    }
    if (report.triggered > 0 || report.failed > 0) {
      logger.debug(
        `Alertas: ${report.evaluated} evaluadas, ${report.triggered} disparadas, ` +
          `${report.skipped} sin cotización nueva, ${report.failed} con error`,
      );
    }
    return report;
  }

  /** Evalúa las alertas de un instrumento con su cotización. */
  private async evaluateInstrument(
    quote: Quote,
    alerts: readonly ActiveAlert[],
    report: EvaluationReport,
  ): Promise<void> {
    const { store, logger } = this.deps;
    const quotedAt = new Date(quote.updatedAt);
    if (Number.isNaN(quotedAt.getTime())) {
      logger.warn(`La cotización de ${quote.symbol} no trae una fecha válida: no se evalúa`);
      report.failed += alerts.length;
      return;
    }

    // Solo las que no han visto ya esta cotización (ni una posterior).
    const fresh = alerts.filter(
      (alert) =>
        alert.lastEvaluatedAt === null || quotedAt.getTime() > alert.lastEvaluatedAt.getTime(),
    );
    report.skipped += alerts.length - fresh.length;
    if (fresh.length === 0) return;

    const first = fresh[0] as ActiveAlert;
    let sessionDate: string;
    try {
      sessionDate = quoteSessionDate(quote.symbol, first.instrument.type, quotedAt);
    } catch (error) {
      logger.warn(`No se pudo ver la sesión de ${quote.symbol}: ${describeError(error)}`);
      report.failed += fresh.length;
      return;
    }

    // Una consulta por instrumento, y solo si alguna alerta necesita cierres diarios.
    const needed = Math.max(...fresh.map((alert) => closesNeeded(alert.condition)));
    let closes: DailyClose[] = [];
    if (needed > 0) {
      try {
        closes = await store.dailyCloses(first.instrumentId, needed);
      } catch (error) {
        // Sin cierres solo fallan las que los necesitan; las de precio y cambio % siguen.
        logger.warn(
          `No se pudieron leer las velas diarias de ${quote.symbol}: ${describeError(error)}`,
        );
      }
    }

    for (const alert of fresh) {
      try {
        const required = closesNeeded(alert.condition);
        if (required > 0 && closes.length === 0) {
          report.skipped++;
          continue;
        }
        const outcome = await this.evaluateAlert(alert, quote, quotedAt, sessionDate, closes);
        if (outcome === 'skipped') report.skipped++;
        else {
          report.evaluated++;
          if (outcome === 'triggered') report.triggered++;
        }
      } catch (error) {
        report.failed++;
        logger.warn(
          `Alerta ${alert.id} (${quote.symbol}): no se pudo evaluar: ${describeError(error)}`,
        );
      }
    }
  }

  private async evaluateAlert(
    alert: ActiveAlert,
    quote: Quote,
    quotedAt: Date,
    sessionDate: string,
    closes: readonly DailyClose[],
  ): Promise<'evaluated' | 'triggered' | 'skipped'> {
    const { store, logger } = this.deps;
    const required = closesNeeded(alert.condition);
    const observation = observeAlert(alert.condition, {
      price: quote.price,
      changePercent: quote.changePercent,
      sessionDate,
      closes: required > 0 ? closes.slice(-required) : [],
    });
    // Sin datos suficientes (por ejemplo, menos cierres de los que pide la media): no hay nada que guardar.
    if (observation === null) return 'skipped';

    const result = evaluateAlert(
      {
        condition: alert.condition,
        armed: alert.armed,
        armedAfterSession: alert.armedAfterSession,
        // Sin `lastEvaluatedAt` la API no vio datos al crearla o reactivarla: esta primera observación
        // decide el estado inicial (armada, o en espera si ya se cumple) y no puede dispararla.
        neverObserved: alert.lastEvaluatedAt === null,
      },
      observation,
      sessionDate,
    );
    const record = {
      value: observation.value,
      at: quotedAt,
      armed: result.armed,
      armedAfterSession: result.armedAfterSession,
    };

    if (!result.trigger) {
      // Si otro evaluador se adelantó o el usuario la tocó, no se escribe: la próxima cotización decide.
      await store.recordEvaluation(alert, record);
      return 'evaluated';
    }

    const now = this.deps.now();
    const simulated = await this.deps.isSimulated();
    const data: AlertNotificationData = {
      condition: alert.condition,
      symbol: alert.instrument.symbol,
      name: alert.instrument.name,
      currency: alert.instrument.currency,
      value: observation.value,
      reference: referenceOf(alert, observation.reference),
      price: quote.price,
      quotedAt: quotedAt.toISOString(),
    };
    const stored = await store.trigger(alert, { ...record, now, simulated, data });
    if (stored === null) {
      logger.debug(
        `Alerta ${alert.id} (${quote.symbol}): ya no estaba activa y sin cambios; no se dispara`,
      );
      return 'evaluated';
    }

    logger.log(
      `Alerta ${alert.id} disparada en ${quote.symbol}: ` +
        `${describeAlertCondition(alert.condition, alert.instrument.currency)} ` +
        `(valor ${observation.value}${simulated ? '; datos simulados' : ''})`,
    );
    await this.publish({
      id: stored.id,
      alertId: alert.id,
      data,
      simulated,
      createdAt: stored.createdAt.toISOString(),
      readAt: null,
    });
    return 'triggered';
  }

  /** Publica el aviso; si Redis falla, el aviso ya está en la BD y solo se registra. */
  private async publish(item: NotificationItem): Promise<void> {
    try {
      await this.deps.publisher.publish(item);
    } catch (error) {
      this.deps.logger.warn(
        `El aviso ${item.id} de la alerta ${item.alertId ?? '?'} ya está guardado, pero no se pudo ` +
          `publicar en Redis (la campana lo verá al recargar): ${describeError(error)}`,
      );
    }
  }
}

/**
 * Valor con el que se comparó: el de la media móvil en `sma` y el umbral en el resto (la observación
 * solo trae `reference` en las de media móvil).
 */
function referenceOf(alert: ActiveAlert, observed: number | null): number | null {
  if (observed !== null) return observed;
  const { condition } = alert;
  if (condition.kind === 'sma') return null;
  const threshold = Number(condition.threshold);
  return Number.isFinite(threshold) ? threshold : null;
}
