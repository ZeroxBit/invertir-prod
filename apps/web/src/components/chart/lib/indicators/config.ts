import type { Timeframe } from '@invertir/shared';
import { SERIES_PALETTE_SIZE } from '../colors';
import { defaultParams, isApplicable, validateParams } from './definitions';
import {
  MAX_OVERLAYS,
  MAX_PANELS,
  isIndicatorKind,
  isOverlayKind,
  type IndicatorInstance,
  type IndicatorKind,
  type IndicatorParams,
} from './types';

/** Cuántos de los indicadores activos van sobre el precio. */
export function countOverlays(instances: readonly IndicatorInstance[]): number {
  return instances.filter((instance) => isOverlayKind(instance.kind)).length;
}

/** Cuántos de los indicadores activos tienen panel propio. */
export function countPanels(instances: readonly IndicatorInstance[]): number {
  return instances.length - countOverlays(instances);
}

/**
 * Por qué no se puede añadir un indicador (para mostrarlo al usuario), o `null` si se puede:
 * se llegó al máximo de superpuestos (8) o de paneles (4), o es el VWAP con velas que no son
 * intradía.
 */
export function addBlockedReason(
  instances: readonly IndicatorInstance[],
  kind: IndicatorKind,
  interval: Timeframe,
): string | null {
  if (!isApplicable(kind, interval)) {
    return 'El VWAP solo está disponible con intervalos intradía (de 1m a 4h)';
  }
  if (isOverlayKind(kind)) {
    return countOverlays(instances) >= MAX_OVERLAYS
      ? `Máximo ${MAX_OVERLAYS} indicadores sobre el precio: quita alguno para añadir otro`
      : null;
  }
  return countPanels(instances) >= MAX_PANELS
    ? `Máximo ${MAX_PANELS} paneles de indicadores: quita alguno para añadir otro`
    : null;
}

/** Primer identificador libre de un tipo: `sma-1`, `sma-2`… */
function nextId(instances: readonly IndicatorInstance[], kind: IndicatorKind): string {
  const used = new Set(instances.map((instance) => instance.id));
  for (let n = 1; ; n += 1) {
    if (!used.has(`${kind}-${n}`)) return `${kind}-${n}`;
  }
}

/** Primera posición libre de la paleta. */
function nextSlot(instances: readonly IndicatorInstance[]): number {
  const used = new Set(instances.map((instance) => instance.slot));
  for (let slot = 0; slot < SERIES_PALETTE_SIZE; slot += 1) {
    if (!used.has(slot)) return slot;
  }
  return instances.length % SERIES_PALETTE_SIZE;
}

export type AddResult =
  | { ok: true; instances: IndicatorInstance[]; added: IndicatorInstance }
  | { ok: false; reason: string };

/**
 * Añade un indicador al final (con sus parámetros por defecto, salvo que se den otros) o explica
 * por qué no se puede. No modifica la lista recibida.
 */
export function addIndicator(
  instances: readonly IndicatorInstance[],
  kind: IndicatorKind,
  interval: Timeframe,
  params: IndicatorParams = defaultParams(kind),
): AddResult {
  const reason = addBlockedReason(instances, kind, interval);
  if (reason) return { ok: false, reason };
  const added: IndicatorInstance = {
    id: nextId(instances, kind),
    kind,
    params,
    slot: nextSlot(instances),
  };
  return { ok: true, instances: [...instances, added], added };
}

/** Quita un indicador por su `id` (si no existe, devuelve la lista igual). */
export function removeIndicator(
  instances: readonly IndicatorInstance[],
  id: string,
): IndicatorInstance[] {
  return instances.filter((instance) => instance.id !== id);
}

/** Cambia los parámetros de un indicador, conservando su `id`, su color y su posición. */
export function updateIndicator(
  instances: readonly IndicatorInstance[],
  id: string,
  params: IndicatorParams,
): IndicatorInstance[] {
  return instances.map((instance) => (instance.id === id ? { ...instance, params } : instance));
}

const ID_PATTERN = /^[a-z0-9]+-[0-9]{1,3}$/;

/**
 * Valida los indicadores leídos de `localStorage` (que puede haberse editado o corrompido). Se
 * descarta cada elemento que no cumpla el esquema (tipo desconocido, parámetros fuera de rango o
 * que faltan, `id` o `slot` inválidos o repetidos) y los que sobrepasen los máximos; el resto se
 * conserva. Si el valor no es una lista, no hay indicadores.
 */
export function parseIndicators(value: unknown): IndicatorInstance[] {
  if (!Array.isArray(value)) return [];
  const result: IndicatorInstance[] = [];
  const ids = new Set<string>();
  const slots = new Set<number>();

  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const { id, kind, params, slot } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !ID_PATTERN.test(id) || ids.has(id)) continue;
    if (!isIndicatorKind(kind)) continue;
    if (typeof params !== 'object' || params === null || Array.isArray(params)) continue;
    if (!Number.isInteger(slot) || (slot as number) < 0 || (slot as number) >= SERIES_PALETTE_SIZE)
      continue;
    if (slots.has(slot as number)) continue;
    const validation = validateParams(kind, params as Record<string, unknown>);
    if (!validation.ok) continue;
    // Los máximos: lo que sobra se descarta.
    const next: IndicatorInstance = { id, kind, params: validation.params, slot: slot as number };
    if (
      isOverlayKind(kind)
        ? countOverlays(result) >= MAX_OVERLAYS
        : countPanels(result) >= MAX_PANELS
    )
      continue;
    ids.add(id);
    slots.add(next.slot);
    result.push(next);
  }
  return result;
}
