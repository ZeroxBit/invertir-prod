import { isIntraday, type Candle, type Timeframe } from '@invertir/shared';

/*
 * Lightweight Charts pinta todos los `time` numéricos como si fueran UTC. Para que el usuario vea
 * las horas de SU zona (9:30 ET → 8:30 en Ciudad de México), las velas intradía se desplazan: al
 * `time` real se le suma el desfase de la zona del navegador EN ESE INSTANTE (con `Intl`, así el
 * cambio de hora de verano se respeta vela a vela). Las velas de 1D, 1S y 1M son FECHAS (las 00:00
 * UTC de la sesión) y no se desplazan.
 */

/** Los desfases solo cambian en un cambio de hora, que cae en un múltiplo de 15 minutos. */
const OFFSET_WINDOW_SECONDS = 900;
const MAX_CACHED_OFFSETS = 20_000;

const formatters = new Map<string, Intl.DateTimeFormat>();
const offsets = new Map<string, Map<number, number>>();

function formatterFor(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? '';
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      ...(timeZone ? { timeZone } : {}),
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(key, formatter);
  }
  return formatter;
}

/** Zona horaria IANA del navegador (`America/Mexico_City`), o `undefined` si no se puede saber. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Desfase de una zona respecto a UTC, en segundos, en un instante (`time`, segundos Unix): positivo
 * al este de Greenwich (Madrid en invierno: 3600) y negativo al oeste (Ciudad de México: -21600).
 * Sin `timeZone` usa la del navegador.
 */
export function zoneOffsetSeconds(time: number, timeZone?: string): number {
  const zoneKey = timeZone ?? '';
  let cache = offsets.get(zoneKey);
  if (!cache) {
    cache = new Map();
    offsets.set(zoneKey, cache);
  }
  const windowKey = Math.floor(time / OFFSET_WINDOW_SECONDS);
  const cached = cache.get(windowKey);
  if (cached !== undefined) return cached;

  const seconds = Math.floor(time);
  const parts = formatterFor(timeZone).formatToParts(new Date(seconds * 1000));
  const value = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  // Algunos motores dan "24" a medianoche aun con `h23`.
  const hour = value('hour') % 24;
  const wallClock = Date.UTC(
    value('year'),
    value('month') - 1,
    value('day'),
    hour,
    value('minute'),
    value('second'),
  );
  const offset = Math.round(wallClock / 1000) - seconds;

  if (cache.size >= MAX_CACHED_OFFSETS) cache.clear();
  cache.set(windowKey, offset);
  return offset;
}

/** Desplaza un instante a la hora de pared de la zona: lo que Lightweight Charts pintará como UTC. */
export function shiftToZone(time: number, timeZone?: string): number {
  return time + zoneOffsetSeconds(time, timeZone);
}

/**
 * `time` con el que se dibuja una vela: desplazado a la zona del navegador si el intervalo es
 * intradía y tal cual si es diario, semanal o mensual (son fechas).
 */
export function chartTime(time: number, interval: Timeframe, timeZone?: string): number {
  return isIntraday(interval) ? shiftToZone(time, timeZone) : time;
}

/** Una vela colocada en el eje: su `time` de dibujo y su posición en la lista de velas reales. */
export interface PlacedCandle {
  time: number;
  index: number;
}

/**
 * Coloca las velas en el eje: calcula el `time` de dibujo de cada una y descarta las que no
 * quedarían en orden estrictamente ascendente (Lightweight Charts lanza un error con datos
 * desordenados o repetidos). Solo pasa al retrasar el reloj una hora (fin del horario de verano) en
 * instrumentos que cotizan toda la noche: esa hora repetida se muestra una sola vez.
 */
export function placeCandles(
  candles: readonly Candle[],
  interval: Timeframe,
  timeZone?: string,
): PlacedCandle[] {
  const placed: PlacedCandle[] = [];
  let previous = -Infinity;
  candles.forEach((candle, index) => {
    const time = chartTime(candle.time, interval, timeZone);
    if (time <= previous) return;
    previous = time;
    placed.push({ time, index });
  });
  return placed;
}
