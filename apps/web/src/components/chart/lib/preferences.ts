import { isTimeframe, type Timeframe } from '@invertir/shared';
import { isChartType, type ChartType } from './options';

/** Clave de `localStorage` con las preferencias del gráfico. */
export const PREFERENCES_KEY = 'invertir-pro:chart';

/** Preferencias que se recuerdan entre visitas: el tipo de gráfico y el último intervalo. */
export interface ChartPreferences {
  chartType?: ChartType;
  interval?: Timeframe;
}

/** Almacén mínimo (el `localStorage` del navegador o uno de prueba). */
export type PreferencesStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** El `localStorage`, o `null` si no existe o el navegador lo bloquea (puede lanzar al acceder). */
function defaultStorage(): PreferencesStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Interpreta el texto guardado: ignora lo que no sea JSON, un objeto o un valor válido. */
export function parsePreferences(raw: string | null | undefined): ChartPreferences {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return {};
    const { chartType, interval } = value as Record<string, unknown>;
    return {
      ...(isChartType(chartType) ? { chartType } : {}),
      ...(isTimeframe(interval) ? { interval } : {}),
    };
  } catch {
    return {};
  }
}

/** Texto guardado en bruto, o `null` si no hay o no se puede leer. */
export function readRawPreferences(
  storage: PreferencesStorage | null = defaultStorage(),
): string | null {
  try {
    return storage?.getItem(PREFERENCES_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Lee las preferencias; sin `localStorage` (o con datos corruptos) devuelve `{}`. */
export function readPreferences(
  storage: PreferencesStorage | null = defaultStorage(),
): ChartPreferences {
  return parsePreferences(readRawPreferences(storage));
}

/** Guarda `patch` junto a lo que ya había. Si `localStorage` falla, no pasa nada. */
export function writePreferences(
  patch: ChartPreferences,
  storage: PreferencesStorage | null = defaultStorage(),
): void {
  try {
    const next = { ...readPreferences(storage), ...patch };
    storage?.setItem(PREFERENCES_KEY, JSON.stringify(next));
  } catch {
    // Almacenamiento lleno o bloqueado: el gráfico sigue funcionando con lo elegido en pantalla.
  }
}
