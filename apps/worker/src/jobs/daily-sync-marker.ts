import type { DailySyncScope } from '../constants';
import type { DataKind } from '../data-kind/data-kind';
import { describeError } from './errors';
import type { JobLogger } from './types';

/** Prefijo de las claves de Redis: una por ámbito de `daily-sync` (`daily-sync:last-ok:markets`). */
export const DAILY_SYNC_MARKER_PREFIX = 'daily-sync:last-ok:';

/**
 * Memoria de cuándo terminó bien por última vez cada `daily-sync` (`markets` e `irish`).
 *
 * Los `daily-sync` son jobs periódicos de hora fija (22:15 y 07:00 UTC). Si el worker está apagado a
 * esa hora el job se pierde: al arrancar solo se registra el scheduler para la hora siguiente. Con esta
 * marca, el arranque puede saber si le tocó correr desde la última vez que terminó bien (ver
 * `JobsStartup`) y recuperarlo UNA vez.
 *
 * La marca lleva el tipo de datos (`mock` o `real`) con el que se hizo: una marca de otro tipo cuenta
 * como si no hubiera ninguna. Así, tras pasar de mock a datos reales, la sincronización simulada no
 * impide la primera real.
 */
export interface DailySyncMarker {
  /**
   * Cuándo terminó bien por última vez el `daily-sync` del ámbito con datos de ese tipo; `undefined` si
   * no hay marca, es de otro tipo o no se pudo leer (en ese caso se actúa como si no hubiera).
   */
  lastDone(scope: DailySyncScope, kind: DataKind): Promise<Date | undefined>;
  /** Anota que el `daily-sync` del ámbito terminó bien en `at`. Nunca lanza. */
  record(scope: DailySyncScope, kind: DataKind, at: Date): Promise<void>;
}

/** Parte de ioredis que usa {@link RedisDailySyncMarker}. */
export interface MarkerRedis {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<unknown>;
}

/**
 * {@link DailySyncMarker} en Redis: `SET daily-sync:last-ok:<ámbito> {"kind":"mock","at":"..."}` SIN
 * caducidad (sobrevive a los reinicios del worker y de Redis con persistencia). Nunca lanza: si Redis
 * falla se registra y se actúa como si no hubiera marca.
 */
export class RedisDailySyncMarker implements DailySyncMarker {
  constructor(
    private readonly redis: MarkerRedis,
    private readonly logger: JobLogger,
  ) {}

  async lastDone(scope: DailySyncScope, kind: DataKind): Promise<Date | undefined> {
    try {
      const raw = await this.redis.get(keyOf(scope));
      if (raw === null) return undefined;
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null) return undefined;
      const { kind: storedKind, at } = parsed as { kind?: unknown; at?: unknown };
      if (storedKind !== kind || typeof at !== 'string') return undefined;
      const date = new Date(at);
      return Number.isNaN(date.getTime()) ? undefined : date;
    } catch (error) {
      this.logger.warn(
        `daily-sync (${scope}): no se pudo leer cuándo terminó la última vez: ${describeError(error)}`,
      );
      return undefined;
    }
  }

  async record(scope: DailySyncScope, kind: DataKind, at: Date): Promise<void> {
    try {
      await this.redis.set(keyOf(scope), JSON.stringify({ kind, at: at.toISOString() }));
    } catch (error) {
      this.logger.warn(
        `daily-sync (${scope}): no se pudo anotar que terminó bien: ${describeError(error)}`,
      );
    }
  }
}

function keyOf(scope: DailySyncScope): string {
  return `${DAILY_SYNC_MARKER_PREFIX}${scope}`;
}
