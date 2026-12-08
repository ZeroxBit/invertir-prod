import type { Prisma } from '@prisma/client';

import { INSTRUMENT_SUMMARY_SELECT } from '../instruments/instruments.types';

/** Campos de una alerta que lee la API, con su instrumento. */
export const ALERT_SELECT = {
  id: true,
  kind: true,
  direction: true,
  threshold: true,
  period: true,
  status: true,
  armed: true,
  armedAfterSession: true,
  note: true,
  lastValue: true,
  lastEvaluatedAt: true,
  triggeredAt: true,
  triggeredValue: true,
  createdAt: true,
  instrument: { select: INSTRUMENT_SUMMARY_SELECT },
} as const satisfies Prisma.AlertSelect;

/** Alerta de la BD con su instrumento. */
export type AlertRecord = Prisma.AlertGetPayload<{ select: typeof ALERT_SELECT }>;

/** Instrumento con lo que hace falta para decidir si se puede crear una alerta. */
export interface AlertableInstrument {
  id: number;
  symbol: string;
  name: string;
  exchange: string;
  micCode: string | null;
  type: AlertRecord['instrument']['type'];
  currency: string;
  isActive: boolean;
}

/** Lo que se guarda al crear una alerta. */
export interface AlertInsert {
  instrumentId: number;
  kind: AlertRecord['kind'];
  direction: AlertRecord['direction'];
  /** Texto decimal, o `null` en las de media móvil. */
  threshold: string | null;
  period: number | null;
  armed: boolean;
  /** `YYYY-MM-DD`, o `null`. */
  armedAfterSession: string | null;
  note: string | null;
  lastValue: number | null;
  lastEvaluatedAt: Date | null;
}

/** Lo que se cambia de una alerta (solo las claves presentes). */
export interface AlertPatch {
  kind?: AlertRecord['kind'];
  direction?: AlertRecord['direction'];
  threshold?: string | null;
  period?: number | null;
  status?: AlertRecord['status'];
  armed?: boolean;
  armedAfterSession?: string | null;
  note?: string | null;
  lastValue?: number | null;
  lastEvaluatedAt?: Date | null;
  triggeredAt?: Date | null;
  triggeredValue?: number | null;
}
