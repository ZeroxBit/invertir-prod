import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MAX_ALERTS,
  isAlertable,
  type AlertItem,
  type AlertPreview,
  type AlertsResponse,
} from '@invertir/shared';

import { AlertObserverService } from './alert-observer.service';
import { MarketDataKindService } from '../market-data/market-data-kind.service';
import { QuoteIntervalService } from '../market-data/quote-interval.service';
import { TrackingRedisService } from '../tracking/tracking-redis.service';
import { conditionFromColumns, conditionToColumns } from './alert-condition';
import { needsObservation, observationFits, planUpdate } from './alert-plan';
import type { AlertChanges, NewAlertData } from './alert-input';
import { toAlertItem, sortAlerts } from './alerts.mapper';
import { AlertsRepository } from './alerts.repository';
import type { AlertPatch, AlertableInstrument } from './alerts.types';

/** Mensaje del 400 al crear una alerta de algo que no es una acción, un ETF, una divisa ni cripto. */
export const NOT_ALERTABLE_ERROR =
  'Solo se pueden crear alertas de acciones, ETF, divisas y criptomonedas';

/** Mensaje del 400 al crear una alerta de un instrumento dado de baja. */
export const INACTIVE_ERROR = 'Este instrumento está dado de baja y no se pueden crear alertas';

/** Mensaje del 409 al superar el máximo. */
export const LIMIT_REACHED_ERROR = `Has alcanzado el máximo de ${MAX_ALERTS} alertas: borra alguna para crear otra`;

/** Mensaje del 409 al duplicar una alerta activa. */
export const DUPLICATE_ERROR =
  'Ya tienes una alerta activa igual (misma condición) sobre este instrumento';

/** Mensaje del 409 si la alerta cambió entre leerla y guardarla (otra petición simultánea). */
export const CHANGED_MEANWHILE_ERROR = 'La alerta cambió mientras se guardaba: vuelve a intentarlo';

/** Mensaje del 404 de una alerta que no existe. */
export function noAlert(id: number): string {
  return `No existe la alerta ${id}`;
}

@Injectable()
export class AlertsService {
  constructor(
    private readonly repository: AlertsRepository,
    private readonly observer: AlertObserverService,
    private readonly tracking: TrackingRedisService,
    private readonly marketDataKind: MarketDataKindService,
    private readonly quoteInterval: QuoteIntervalService,
  ) {}

  /**
   * Alertas (de un símbolo, o todas) con su orden: disparadas (las más recientes primero), activas y
   * pausadas; el máximo, cada cuánto se evalúan y el tipo de datos de mercado.
   */
  async list(symbol?: string): Promise<AlertsResponse> {
    const [records, quoteIntervalSeconds, marketDataKind] = await Promise.all([
      this.repository.list(symbol),
      this.quoteInterval.read(),
      this.marketDataKind.read(),
    ]);
    return {
      items: sortAlerts(records).map(toAlertItem),
      max: MAX_ALERTS,
      quoteIntervalSeconds,
      marketDataKind,
    };
  }

  /**
   * Lo que enseña el formulario antes de guardar: el valor actual de la condición y si ya se cumple
   * (en cuyo caso la alerta quedaría en espera). No comprueba el máximo ni los duplicados.
   *
   * @throws {NotFoundException} Si el instrumento no existe.
   * @throws {BadRequestException} Si no es una acción, un ETF, una divisa ni cripto, o está dado de baja.
   */
  async preview(data: NewAlertData): Promise<AlertPreview> {
    const instrument = await this.requireAlertable(data.symbol);
    return this.observer.preview(instrument, data.condition);
  }

  /**
   * Crea una alerta. Si la condición ya se cumple queda en espera (hasta que deje de cumplirse).
   *
   * @throws {NotFoundException} Si el instrumento no existe.
   * @throws {BadRequestException} Si no es una acción, un ETF, una divisa ni cripto, o está dado de baja.
   * @throws {ConflictException} Si ya hay {@link MAX_ALERTS} alertas o la misma alerta activa.
   */
  async create(data: NewAlertData): Promise<AlertItem> {
    const instrument = await this.requireAlertable(data.symbol);
    const columns = conditionToColumns(data.condition);
    // Se mira ANTES del lock: dentro, las consultas de la observación ocuparían una conexión más
    // mientras las demás peticiones esperan en cola con la suya.
    const start = this.observer.startFrom(
      await this.observer.observe(instrument, data.condition),
      data.condition,
    );

    const created = await this.repository.locked(async (alerts) => {
      if ((await alerts.count()) >= MAX_ALERTS) throw new ConflictException(LIMIT_REACHED_ERROR);
      if (await alerts.hasActiveDuplicate(instrument.id, columns)) {
        throw new ConflictException(DUPLICATE_ERROR);
      }
      return alerts.create({
        instrumentId: instrument.id,
        ...columns,
        armed: start.armed,
        armedAfterSession: start.armedAfterSession,
        note: data.note,
        lastValue: start.lastValue,
        lastEvaluatedAt: start.lastEvaluatedAt,
      });
    });

    await this.tracking.publish('alerts');
    return toAlertItem(created);
  }

  /**
   * Cambia una alerta: pausarla, reactivarla (limpia el disparo y la reevalúa desde cero: queda en
   * espera si la condición ya se cumple), cambiar su condición (igual, y reactiva una disparada) o su
   * nota.
   *
   * @throws {NotFoundException} Si no existe.
   * @throws {ConflictException} Si al quedar activa duplicaría otra alerta activa, o si cambió mientras
   *   se guardaba.
   */
  async update(id: number, changes: AlertChanges): Promise<AlertItem> {
    const before = await this.repository.findById(id);
    if (before === null) throw new NotFoundException(noAlert(id));
    const plan = planUpdate(
      { status: before.status, condition: conditionFromColumns(before) },
      changes,
    );
    // Se mira ANTES del lock (ver `create`); dentro se comprueba que lo observado sigue valiendo.
    const observedFor = needsObservation(plan) ? plan.condition : null;
    const observed =
      observedFor === null
        ? null
        : this.observer.startFrom(
            await this.observer.observe(before.instrument, observedFor),
            observedFor,
          );

    const updated = await this.repository.locked(async (alerts) => {
      const current = await alerts.find(id);
      if (current === null) throw new NotFoundException(noAlert(id));
      // El plan se recalcula con la alerta tal como está AHORA (el worker o otra petición pudieron
      // cambiarla): si necesita lo observado y la condición ya no es la que se observó, se reintenta.
      const locked = planUpdate(
        { status: current.status, condition: conditionFromColumns(current) },
        changes,
      );
      if (!observationFits(observedFor, locked))
        throw new ConflictException(CHANGED_MEANWHILE_ERROR);
      const start = needsObservation(locked) ? observed : null;

      const columns = conditionToColumns(locked.condition);
      const patch: AlertPatch = { status: locked.status };
      if (changes.note !== undefined) patch.note = changes.note;
      if (changes.condition !== undefined) Object.assign(patch, columns);
      if (locked.restart) {
        // Se reevalúa desde cero: lo observado y el disparo anteriores ya no valen.
        patch.armed = start?.armed ?? true;
        patch.armedAfterSession = start?.armedAfterSession ?? null;
        patch.lastValue = start?.lastValue ?? null;
        patch.lastEvaluatedAt = start?.lastEvaluatedAt ?? null;
        if (locked.status === 'active') {
          patch.triggeredAt = null;
          patch.triggeredValue = null;
        }
        if (
          locked.status === 'active' &&
          (await alerts.hasActiveDuplicate(current.instrument.id, columns, id))
        ) {
          throw new ConflictException(DUPLICATE_ERROR);
        }
      }
      return alerts.update(id, patch);
    });

    await this.tracking.publish('alerts');
    return toAlertItem(updated);
  }

  /**
   * Borra una alerta. Sus avisos se conservan (sin alerta).
   *
   * @throws {NotFoundException} Si no existe.
   */
  async remove(id: number): Promise<void> {
    await this.repository.locked(async (alerts) => {
      if ((await alerts.find(id)) === null) throw new NotFoundException(noAlert(id));
      await alerts.remove(id);
    });
    await this.tracking.publish('alerts');
  }

  private async requireAlertable(symbol: string): Promise<AlertableInstrument> {
    const instrument = await this.repository.findInstrument(symbol);
    if (instrument === null) {
      throw new NotFoundException(`No existe el instrumento ${symbol}`);
    }
    if (!isAlertable(instrument.type)) throw new BadRequestException(NOT_ALERTABLE_ERROR);
    if (!instrument.isActive) throw new BadRequestException(INACTIVE_ERROR);
    return instrument;
  }
}
