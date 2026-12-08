import {
  ALERT_DIRECTIONS,
  ALERT_KINDS,
  ALERT_RSI_PERIOD,
  ALERT_SMA_PERIODS,
  type AlertCondition,
  type AlertDirection,
  type AlertKind,
  type AlertSmaPeriod,
} from '@invertir/shared';
import type { Prisma } from '@prisma/client';

import { decimalToText } from '../common/decimal-text';

/** Un umbral escrito en decimal (con signo opcional): lo que el worker guarda en un aviso. */
const STORED_THRESHOLD = /^-?\d+(\.\d+)?$/;

/**
 * Interpreta un valor desconocido (por ejemplo, el JSON de un aviso que publicó el worker) como una
 * condición de alerta, o `null` si no lo es. Devuelve una copia limpia con solo los campos de su
 * tipo. Es una comprobación de FORMA: los límites de lo que el usuario puede escribir los aplica el
 * validador de la entrada (`parseCondition`).
 */
export function toAlertCondition(value: unknown): AlertCondition | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const { kind, direction } = record;
  if (!(ALERT_KINDS as readonly unknown[]).includes(kind)) return null;
  if (!(ALERT_DIRECTIONS as readonly unknown[]).includes(direction)) return null;

  if (kind === 'sma') {
    const { period } = record;
    if (!(ALERT_SMA_PERIODS as readonly unknown[]).includes(period)) return null;
    return {
      kind: 'sma',
      direction: direction as AlertDirection,
      period: period as AlertSmaPeriod,
    };
  }
  const { threshold } = record;
  if (typeof threshold !== 'string' || !STORED_THRESHOLD.test(threshold)) return null;
  return {
    kind: kind as Exclude<AlertKind, 'sma'>,
    direction: direction as AlertDirection,
    threshold,
  };
}

/** Columnas de una alerta que describen su condición. */
export interface ConditionColumns {
  kind: AlertKind;
  direction: AlertDirection;
  threshold: Prisma.Decimal | null;
  period: number | null;
}

/** La condición de una alerta guardada. El umbral sale sin ceros de relleno ni notación científica. */
export function conditionFromColumns(row: ConditionColumns): AlertCondition {
  if (row.kind === 'sma') {
    return {
      kind: 'sma',
      direction: row.direction,
      period: row.period as AlertSmaPeriod,
    };
  }
  return {
    kind: row.kind,
    direction: row.direction,
    threshold: row.threshold === null ? '0' : decimalToText(row.threshold),
  };
}

/** Las columnas de la BD que describen una condición (el RSI siempre es de {@link ALERT_RSI_PERIOD} periodos). */
export function conditionToColumns(condition: AlertCondition): {
  kind: AlertKind;
  direction: AlertDirection;
  threshold: string | null;
  period: number | null;
} {
  switch (condition.kind) {
    case 'sma':
      return {
        kind: 'sma',
        direction: condition.direction,
        threshold: null,
        period: condition.period,
      };
    case 'rsi':
      return {
        kind: 'rsi',
        direction: condition.direction,
        threshold: condition.threshold,
        period: ALERT_RSI_PERIOD,
      };
    case 'price':
    case 'change_percent':
      return {
        kind: condition.kind,
        direction: condition.direction,
        threshold: condition.threshold,
        period: null,
      };
  }
}
