import { ALERT_SMA_PERIODS, type AlertCondition } from '@invertir/shared';
import { Injectable, Logger } from '@nestjs/common';
import type { DailyClose } from '@invertir/alerts';
import { Prisma } from '@prisma/client';

import type { JobLogger } from '../jobs/types';
import { PrismaService } from '../prisma/prisma.service';
import type {
  ActiveAlert,
  AlertEvaluationRecord,
  AlertEvaluationStore,
  AlertTrigger,
  StoredNotification,
} from './ports';

/** Una fecha `YYYY-MM-DD` como el `Date` (medianoche UTC) con el que Prisma escribe y compara columnas `DATE`. */
const toDateColumn = (date: string | null): Date | null =>
  date === null ? null : new Date(`${date}T00:00:00.000Z`);

/** Condición de una alerta a partir de sus columnas, o `undefined` si la fila es incoherente. */
export function conditionFromColumns(row: {
  kind: 'price' | 'change_percent' | 'rsi' | 'sma';
  direction: 'above' | 'below';
  threshold: { toFixed(): string } | null;
  period: number | null;
}): AlertCondition | undefined {
  if (row.kind === 'sma') {
    const period = ALERT_SMA_PERIODS.find((candidate) => candidate === row.period);
    return period === undefined ? undefined : { kind: 'sma', direction: row.direction, period };
  }
  if (row.threshold === null) return undefined;
  return { kind: row.kind, direction: row.direction, threshold: row.threshold.toFixed() };
}

/**
 * `alerts`, `candles_1d` y `notifications` para el evaluador.
 *
 * Todas las escrituras sobre una alerta son CONDICIONALES (ver {@link AlertEvaluationStore}): la
 * condición va en el `WHERE` del `UPDATE`, así que la decisión de disparar y la escritura son una
 * sola operación atómica en la BD, sin leer-y-escribir con una ventana en medio.
 */
@Injectable()
export class PrismaAlertEvaluationStore implements AlertEvaluationStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: JobLogger = new Logger('Alertas'),
  ) {}

  async listActive(instrumentIds: readonly number[]): Promise<ActiveAlert[]> {
    if (instrumentIds.length === 0) return [];
    const rows = await this.prisma.alert.findMany({
      where: { status: 'active', instrumentId: { in: [...instrumentIds] } },
      select: {
        id: true,
        instrumentId: true,
        kind: true,
        direction: true,
        threshold: true,
        period: true,
        armed: true,
        armedAfterSession: true,
        lastEvaluatedAt: true,
        updatedAt: true,
        instrument: { select: { symbol: true, name: true, currency: true, type: true } },
      },
      orderBy: { id: 'asc' },
    });
    const alerts: ActiveAlert[] = [];
    for (const row of rows) {
      const condition = conditionFromColumns(row);
      if (condition === undefined) {
        // Los CHECK de la BD lo impiden; si pasa, esa alerta se omite y las demás siguen.
        this.logger.warn(`La alerta ${row.id} tiene una condición incoherente en la BD: se omite`);
        continue;
      }
      alerts.push({
        id: row.id,
        instrumentId: row.instrumentId,
        condition,
        armed: row.armed,
        armedAfterSession: row.armedAfterSession?.toISOString().slice(0, 10) ?? null,
        lastEvaluatedAt: row.lastEvaluatedAt,
        version: row.updatedAt,
        instrument: row.instrument,
      });
    }
    return alerts;
  }

  async dailyCloses(instrumentId: number, limit: number): Promise<DailyClose[]> {
    const rows = await this.prisma.candle1d.findMany({
      where: { instrumentId },
      select: { time: true, close: true },
      orderBy: { time: 'desc' },
      take: limit,
    });
    return rows
      .reverse()
      .map((row) => ({ date: row.time.toISOString().slice(0, 10), close: row.close }));
  }

  async recordEvaluation(alert: ActiveAlert, record: AlertEvaluationRecord): Promise<boolean> {
    const result = await this.prisma.alert.updateMany({
      where: this.unchangedSince(alert, record.at),
      data: {
        lastValue: record.value,
        lastEvaluatedAt: record.at,
        armed: record.armed,
        armedAfterSession: toDateColumn(record.armedAfterSession),
        // Una evaluación no es una edición: `updated_at` no se toca, o dos evaluadores que leyeron lo
        // mismo se invalidarían entre sí y se perdería un disparo.
        updatedAt: alert.version,
      },
    });
    return result.count === 1;
  }

  async trigger(alert: ActiveAlert, trigger: AlertTrigger): Promise<StoredNotification | null> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.alert.updateMany({
        where: this.unchangedSince(alert, trigger.at),
        data: {
          status: 'triggered',
          triggeredAt: trigger.now,
          triggeredValue: trigger.value,
          lastValue: trigger.value,
          lastEvaluatedAt: trigger.at,
          armed: trigger.armed,
          armedAfterSession: toDateColumn(trigger.armedAfterSession),
        },
      });
      if (updated.count !== 1) return null;
      return tx.notification.create({
        data: {
          alertId: alert.id,
          instrumentId: alert.instrumentId,
          data: trigger.data as unknown as Prisma.InputJsonObject,
          simulated: trigger.simulated,
          createdAt: trigger.now,
        },
        select: { id: true, createdAt: true },
      });
    });
  }

  /**
   * La alerta tal como se leyó: sigue `active`, con el mismo `updated_at` (nadie la editó), el mismo
   * armado y sin una evaluación igual o posterior a la de esta cotización.
   */
  private unchangedSince(alert: ActiveAlert, at: Date): Prisma.AlertWhereInput {
    return {
      id: alert.id,
      status: 'active',
      updatedAt: alert.version,
      armed: alert.armed,
      armedAfterSession: toDateColumn(alert.armedAfterSession),
      OR: [{ lastEvaluatedAt: null }, { lastEvaluatedAt: { lt: at } }],
    };
  }
}
