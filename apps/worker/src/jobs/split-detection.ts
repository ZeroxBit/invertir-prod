import type { Candle, InstrumentType } from '@invertir/shared';

/** Sesiones coincidentes mínimas para fiarse de la comparación (una sola vela corregida no es un split). */
export const SPLIT_MIN_SESSIONS = 3;

/** Cuánto pueden diferir entre sí los cocientes de las sesiones (±2 %) para ser "el mismo". */
export const SPLIT_RATIO_TOLERANCE = 0.02;

/** Cuánto se tiene que alejar de 1 el cociente (más de un 15 %) para ser un split y no una revisión de datos. */
export const SPLIT_MIN_DEVIATION = 0.15;

/** Un split sospechado: por cuánto cambió la escala de las velas guardadas. */
export interface SplitSuspicion {
  /** Cociente de lo guardado entre lo que da ahora el proveedor (4 si cada acción pasó a ser 4). */
  ratio: number;
  /** Sesiones que se compararon. */
  sessions: number;
}

/**
 * Tipos de instrumento que pueden tener un split: acciones y ETF. Las divisas y la cripto no, así
 * que un salto uniforme en sus velas sería un fallo de datos y no merece una recarga.
 */
export function canHaveSplit(type: InstrumentType): boolean {
  return type === 'stock' || type === 'etf';
}

/**
 * Detecta si el proveedor ha reescrito el histórico por un split.
 *
 * Las velas del proveedor vienen ajustadas por split, pero `daily-sync` solo reescribe las últimas
 * 10: tras un split, lo anterior queda en la escala vieja. Aquí se comparan los cierres guardados con
 * los recién descargados en las sesiones que coinciden, SIN la última (que puede ser provisional):
 *
 * - si en TODAS el cociente guardado/nuevo es casi el mismo (±{@link SPLIT_RATIO_TOLERANCE}) y se
 *   aleja de 1 en más de {@link SPLIT_MIN_DEVIATION}, es un split;
 * - un movimiento fuerte normal no cambia las velas ya guardadas: el cociente es 1 en todas;
 * - con menos de {@link SPLIT_MIN_SESSIONS} sesiones coincidentes no se concluye nada.
 *
 * @param stored Cierres guardados, por inicio de la vela en segundos Unix.
 * @param fetched Velas diarias recién descargadas (ajustadas por split), en cualquier orden.
 */
export function detectSplit(
  stored: ReadonlyMap<number, number>,
  fetched: readonly Candle[],
): SplitSuspicion | undefined {
  const sorted = [...fetched].sort((a, b) => a.time - b.time);
  const ratios: number[] = [];
  // Sin la última sesión: puede ser provisional y difiere de lo guardado sin que haya split.
  for (const candle of sorted.slice(0, -1)) {
    const old = stored.get(candle.time);
    if (old === undefined || !(old > 0) || !(candle.close > 0)) continue;
    ratios.push(old / candle.close);
  }
  if (ratios.length < SPLIT_MIN_SESSIONS) return undefined;

  const ordered = [...ratios].sort((a, b) => a - b);
  const lowest = ordered[0] as number;
  const highest = ordered[ordered.length - 1] as number;
  // "El mismo cociente ±2 %": existe un valor común del que ninguna sesión se aleja más de un 2 %.
  if (highest / lowest > (1 + SPLIT_RATIO_TOLERANCE) / (1 - SPLIT_RATIO_TOLERANCE)) {
    return undefined;
  }
  const median = ordered[Math.floor(ordered.length / 2)] as number;
  if (Math.abs(median - 1) <= SPLIT_MIN_DEVIATION) return undefined;
  return { ratio: median, sessions: ratios.length };
}

/** Inicios (segundos Unix) de las sesiones que `detectSplit` compara: todas menos la última. */
export function comparedSessions(fetched: readonly Candle[]): number[] {
  return [...fetched]
    .sort((a, b) => a.time - b.time)
    .slice(0, -1)
    .map((candle) => candle.time);
}
