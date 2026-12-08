import { Inject, Injectable } from '@nestjs/common';
import type { AlertCondition, AlertPreview, InstrumentType } from '@invertir/shared';
import {
  closesNeeded,
  initialArming,
  observeAlert,
  type AlertArming,
  type AlertObservation,
} from '@invertir/alerts';
import { quoteSessionDate } from '@invertir/market-data';

import { CLOCK, type Clock } from '../common/clock';
import { todayForUser } from '../common/dates';
import { QuoteReaderService } from '../market-data/quote-reader.service';
import { AlertsRepository } from './alerts.repository';

/** El instrumento de una alerta: lo que hace falta para observarla. */
export interface ObservedInstrument {
  id: number;
  symbol: string;
  type: InstrumentType;
}

/** Lo que se ve de una alerta ahora mismo. */
export interface AlertSnapshot {
  /** Valor, referencia y si se cumple; `null` si no hay cotización o cierres suficientes. */
  observation: AlertObservation | null;
  /** Momento de la cotización usada (ISO 8601), o `null` si no hay cotización. */
  at: string | null;
  /** Fecha de la sesión de la cotización, o `null` si no hay cotización. */
  sessionDate: string | null;
}

/** Cómo queda una alerta al activarla: su armado y lo último que se vio de ella. */
export interface AlertStart extends AlertArming {
  /** Valor observado, o `null` si no hubo observación. */
  lastValue: number | null;
  /**
   * Hora de la COTIZACIÓN observada (su `updatedAt`, la misma que devuelve la vista previa en `at`),
   * no la del reloj: el worker descarta toda cotización con `updatedAt` menor o igual a este valor.
   * Es `null` cuando no hubo observación y va siempre junto con `lastValue`.
   */
  lastEvaluatedAt: Date | null;
}

/**
 * Mira una alerta con los datos de ahora: la cotización (Redis, con respaldo en `quotes_latest`) y
 * las velas diarias guardadas. La usan la vista previa del formulario y el armado inicial al crear,
 * reactivar o cambiar la condición, de modo que dan siempre el mismo resultado.
 */
@Injectable()
export class AlertObserverService {
  constructor(
    private readonly quotes: QuoteReaderService,
    private readonly repository: AlertsRepository,
    @Inject(CLOCK) private readonly now: Clock,
  ) {}

  /** Qué se ve de la condición ahora mismo. */
  async observe(instrument: ObservedInstrument, condition: AlertCondition): Promise<AlertSnapshot> {
    const quote = (await this.quotes.readMany([instrument.symbol])).get(instrument.symbol);
    if (quote === undefined) return { observation: null, at: null, sessionDate: null };

    const sessionDate = quoteSessionDate(
      instrument.symbol,
      instrument.type,
      new Date(quote.updatedAt),
    );
    const needed = closesNeeded(condition);
    const closes = needed === 0 ? [] : await this.repository.findLastCloses(instrument.id, needed);
    return {
      observation: observeAlert(condition, {
        price: quote.price,
        changePercent: quote.changePercent,
        sessionDate,
        closes,
      }),
      at: quote.updatedAt,
      sessionDate,
    };
  }

  /** Lo que enseña el formulario antes de guardar: el valor actual y si la condición ya se cumple. */
  async preview(instrument: ObservedInstrument, condition: AlertCondition): Promise<AlertPreview> {
    const { observation, at } = await this.observe(instrument, condition);
    return {
      value: observation?.value ?? null,
      reference:
        observation === null
          ? thresholdOf(condition)
          : (observation.reference ?? thresholdOf(condition)),
      met: observation?.met ?? null,
      at,
    };
  }

  /** Cómo queda una alerta que se activa ahora: ya cumplida queda en espera; si no, armada. */
  startFrom(snapshot: AlertSnapshot, condition: AlertCondition): AlertStart {
    const { observation, sessionDate, at } = snapshot;
    const arming = initialArming(condition, observation, sessionDate ?? todayForUser(this.now()));
    // La hora de la cotización observada, nunca la del reloj: si fuera la de ahora, el worker
    // ignoraría la cotización de la siguiente sesión cuando su `updatedAt` (p. ej. las 00:00 UTC
    // de una sesión de Londres) es anterior a la hora en que se creó la alerta.
    const observedAt = observation !== null && at !== null ? new Date(at) : null;
    return {
      ...arming,
      lastValue: observedAt === null ? null : (observation?.value ?? null),
      lastEvaluatedAt: observedAt,
    };
  }
}

/** El umbral como número, o `null` en las de media móvil (que se comparan con la media). */
function thresholdOf(condition: AlertCondition): number | null {
  if (condition.kind === 'sma') return null;
  const value = Number(condition.threshold);
  return Number.isFinite(value) ? value : null;
}
