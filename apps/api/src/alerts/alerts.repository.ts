import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { DailyClose } from '@invertir/alerts';

import { dateOnly, formatDateOnly } from '../common/dates';
import { INSTRUMENT_SUMMARY_SELECT } from '../instruments/instruments.types';
import { PrismaService } from '../prisma/prisma.service';
import {
  ALERT_SELECT,
  type AlertInsert,
  type AlertPatch,
  type AlertRecord,
  type AlertableInstrument,
} from './alerts.types';

/**
 * Clave del lock de aviso (`pg_advisory_xact_lock`) que serializa las escrituras de alertas (crear,
 * cambiar y borrar): el máximo y los duplicados se comprueban y se escriben sin que otra petición se
 * cuele en medio. Es un número arbitrario, propio de esta tabla.
 */
export const ALERTS_LOCK_KEY = 7_301_003;

/** Opciones de las transacciones: con muchas escrituras simultáneas hacen cola por el lock. */
const TRANSACTION_OPTIONS = { maxWait: 10_000, timeout: 10_000 } as const;

/** Las columnas de una condición con las que se busca una alerta igual. */
export interface ConditionKey {
  kind: AlertRecord['kind'];
  direction: AlertRecord['direction'];
  threshold: string | null;
  period: number | null;
}

/** Los cambios como los espera Prisma. */
function toPrismaPatch(patch: AlertPatch): Prisma.AlertUncheckedUpdateInput {
  const { armedAfterSession, ...rest } = patch;
  return {
    ...rest,
    ...(armedAfterSession !== undefined && {
      armedAfterSession: armedAfterSession === null ? null : dateOnly(armedAfterSession),
    }),
  };
}

/** Lo que se puede hacer con las alertas DENTRO del lock. Solo existe mientras dura la transacción. */
export class LockedAlerts {
  constructor(private readonly tx: Prisma.TransactionClient) {}

  find(id: number): Promise<AlertRecord | null> {
    return this.tx.alert.findUnique({ where: { id }, select: ALERT_SELECT });
  }

  /** Total de alertas (de cualquier estado). */
  count(): Promise<number> {
    return this.tx.alert.count();
  }

  /**
   * ¿Hay otra alerta ACTIVA del mismo instrumento con exactamente la misma condición? `excludeId`
   * deja fuera a la propia alerta al cambiarla.
   */
  async hasActiveDuplicate(
    instrumentId: number,
    key: ConditionKey,
    excludeId?: number,
  ): Promise<boolean> {
    const found = await this.tx.alert.findFirst({
      where: {
        instrumentId,
        status: 'active',
        kind: key.kind,
        direction: key.direction,
        threshold: key.threshold === null ? null : new Prisma.Decimal(key.threshold),
        period: key.period,
        ...(excludeId !== undefined && { id: { not: excludeId } }),
      },
      select: { id: true },
    });
    return found !== null;
  }

  create(insert: AlertInsert): Promise<AlertRecord> {
    return this.tx.alert.create({
      data: {
        instrumentId: insert.instrumentId,
        kind: insert.kind,
        direction: insert.direction,
        threshold: insert.threshold,
        period: insert.period,
        armed: insert.armed,
        armedAfterSession:
          insert.armedAfterSession === null ? null : dateOnly(insert.armedAfterSession),
        note: insert.note,
        lastValue: insert.lastValue,
        lastEvaluatedAt: insert.lastEvaluatedAt,
      },
      select: ALERT_SELECT,
    });
  }

  update(id: number, patch: AlertPatch): Promise<AlertRecord> {
    return this.tx.alert.update({
      where: { id },
      data: toPrismaPatch(patch),
      select: ALERT_SELECT,
    });
  }

  async remove(id: number): Promise<void> {
    await this.tx.alert.delete({ where: { id } });
  }
}

/** Acceso a la tabla `alerts`. */
@Injectable()
export class AlertsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Datos del instrumento para decidir si se puede crear una alerta, o `null` si no existe. */
  findInstrument(symbol: string): Promise<AlertableInstrument | null> {
    return this.prisma.instrument.findUnique({
      where: { symbol },
      select: { ...INSTRUMENT_SUMMARY_SELECT, isActive: true },
    });
  }

  /** Alertas (de un símbolo, o todas) con su instrumento, sin ordenar: son pocas (máximo 50). */
  list(symbol?: string): Promise<AlertRecord[]> {
    return this.prisma.alert.findMany({
      where: symbol === undefined ? {} : { instrument: { symbol } },
      select: ALERT_SELECT,
    });
  }

  /** La alerta con su instrumento, o `null` si no existe. */
  findById(id: number): Promise<AlertRecord | null> {
    return this.prisma.alert.findUnique({ where: { id }, select: ALERT_SELECT });
  }

  /** Los últimos `limit` cierres diarios guardados del instrumento, en orden ascendente de fecha. */
  async findLastCloses(instrumentId: number, limit: number): Promise<DailyClose[]> {
    const rows = await this.prisma.candle1d.findMany({
      where: { instrumentId },
      orderBy: { time: 'desc' },
      take: limit,
      select: { time: true, close: true },
    });
    return rows.reverse().map((row) => ({ date: formatDateOnly(row.time), close: row.close }));
  }

  /** Ejecuta `work` en una transacción que ya tiene el lock de las escrituras de alertas. */
  locked<T>(work: (alerts: LockedAlerts) => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      // `$executeRaw` y no `$queryRaw`: `pg_advisory_xact_lock` devuelve `void`, que Prisma no sabe leer.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${ALERTS_LOCK_KEY}::bigint)`;
      return work(new LockedAlerts(tx));
    }, TRANSACTION_OPTIONS);
  }
}
