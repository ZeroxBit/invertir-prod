/**
 * Calendario de sesiones del mock. Todo es aritmética entera sobre "días de sesión": el índice
 * de un día es el número de días desde 1970-01-01 (el `time` de una vela diaria es
 * `índice * 86400`).
 */

/** Segundos de un día. */
export const DAY_SECONDS = 86_400;

/** Primer día con datos (2010-01-01). Antes de 2007 las reglas de horario de verano eran otras. */
export const HISTORY_START_DAY = Date.UTC(2010, 0, 1) / 86_400_000;

/**
 * Régimen de negociación de un instrumento:
 * - `equity`: acciones y ETF de EE.UU., de lunes a viernes de 9:30 a 16:00 (America/New_York).
 * - `forex`: divisas, 24 horas de lunes a viernes (días UTC).
 * - `crypto`: criptomonedas, 24x7.
 * - `europe`: ETF de Londres y Xetra, de lunes a viernes de 8:00 a 16:30 UTC (aproximación que
 *   ignora el horario de verano europeo). Solo tienen velas diarias, que aparecen al terminar la
 *   sesión.
 */
export type SessionKind = 'equity' | 'forex' | 'crypto' | 'europe';

/** Sesión de negociación de un día, en segundos Unix: `[startSec, endSec)`. */
export interface Session {
  startSec: number;
  endSec: number;
}

/** Día de la semana de un índice de día (0 = domingo, 6 = sábado). */
export function weekdayOf(dayIndex: number): number {
  return (((dayIndex + 4) % 7) + 7) % 7; // el día 0 (1970-01-01) fue jueves
}

/** Desglosa un índice de día en año, mes (1 a 12) y día del mes. */
export function ymdOf(dayIndex: number): { year: number; month: number; day: number } {
  const date = new Date(dayIndex * 86_400_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** Índice del día de una fecha (`month` de 1 a 12). Admite meses fuera de rango (13 = enero siguiente). */
export function dayOfYmd(year: number, month: number, day: number): number {
  return Date.UTC(year, month - 1, day) / 86_400_000;
}

/** Índice del `n`-ésimo domingo de un mes (`month` de 1 a 12). */
function nthSunday(year: number, month: number, n: number): number {
  const first = dayOfYmd(year, month, 1);
  return first + ((7 - weekdayOf(first)) % 7) + 7 * (n - 1);
}

/** Desfase de America/New_York respecto a UTC, en segundos, en un instante dado. */
export function nyOffsetSeconds(utcSec: number): number {
  const year = new Date(utcSec * 1000).getUTCFullYear();
  // El horario de verano de EE.UU. va del segundo domingo de marzo (2:00 EST = 7:00 UTC) al
  // primer domingo de noviembre (2:00 EDT = 6:00 UTC).
  const start = nthSunday(year, 3, 2) * DAY_SECONDS + 7 * 3600;
  const end = nthSunday(year, 11, 1) * DAY_SECONDS + 6 * 3600;
  return utcSec >= start && utcSec < end ? -4 * 3600 : -5 * 3600;
}

/** Indica si el horario de verano rige a las 9:30 locales del día dado (los domingos de cambio no negocian). */
function isNyDstDay(dayIndex: number): boolean {
  const { year } = ymdOf(dayIndex);
  return dayIndex >= nthSunday(year, 3, 2) && dayIndex < nthSunday(year, 11, 1);
}

/**
 * Sesión de un día, o `undefined` si ese día no se negocia (fin de semana en acciones, ETF y
 * divisas) o es anterior a {@link HISTORY_START_DAY}. Los festivos se ignoran.
 */
export function sessionOnDay(kind: SessionKind, dayIndex: number): Session | undefined {
  if (dayIndex < HISTORY_START_DAY) return undefined;
  const weekday = weekdayOf(dayIndex);
  const isWeekend = weekday === 0 || weekday === 6;
  const midnight = dayIndex * DAY_SECONDS;
  switch (kind) {
    case 'crypto':
      return { startSec: midnight, endSec: midnight + DAY_SECONDS };
    case 'forex':
      return isWeekend ? undefined : { startSec: midnight, endSec: midnight + DAY_SECONDS };
    case 'europe':
      return isWeekend
        ? undefined
        : { startSec: midnight + 8 * 3600, endSec: midnight + 16.5 * 3600 };
    case 'equity': {
      if (isWeekend) return undefined;
      const localMidnightUtc = midnight - (isNyDstDay(dayIndex) ? -4 * 3600 : -5 * 3600);
      return {
        startSec: localMidnightUtc + 9.5 * 3600,
        endSec: localMidnightUtc + 16 * 3600,
      };
    }
  }
}

/** Día de sesión (fecha de Nueva York en acciones; fecha UTC en el resto) al que pertenece un instante. */
export function sessionDayAt(kind: SessionKind, utcSec: number): number {
  const offset = kind === 'equity' ? nyOffsetSeconds(utcSec) : 0;
  return Math.floor((utcSec + offset) / DAY_SECONDS);
}

/** Día de sesión anterior (con negociación) a uno dado, o `undefined` si no hay más historia. */
export function previousSessionDay(kind: SessionKind, dayIndex: number): number | undefined {
  for (let day = dayIndex - 1; day >= HISTORY_START_DAY; day--) {
    if (sessionOnDay(kind, day)) return day;
  }
  return undefined;
}

/** Última barra de 1 minuto con datos en un instante: la que está en curso o la del cierre anterior. */
export interface LatestBar {
  /** Día de sesión de la barra. */
  dayIndex: number;
  /** Sesión de ese día. */
  session: Session;
  /** Índice de la barra: minutos desde 1970-01-01T00:00Z (`time / 60`). */
  minute: number;
}

/**
 * Última barra de 1 minuto que ya empezó en el instante dado: la del minuto en curso si el
 * mercado está abierto o, si no, la última de la sesión anterior. `undefined` antes de
 * {@link HISTORY_START_DAY}.
 */
export function latestBarAt(kind: SessionKind, nowSec: number): LatestBar | undefined {
  let dayIndex = sessionDayAt(kind, nowSec);
  // Como mucho hay que retroceder un fin de semana largo; el margen cubre cualquier caso.
  for (let i = 0; i < 12 && dayIndex >= HISTORY_START_DAY; i++, dayIndex--) {
    const session = sessionOnDay(kind, dayIndex);
    if (session && session.startSec <= nowSec) {
      const minute = Math.min(Math.floor(nowSec / 60), session.endSec / 60 - 1);
      return { dayIndex, session, minute };
    }
  }
  return undefined;
}

/**
 * Última barra de 1 minuto de la última sesión TERMINADA en el instante dado: así se comportan los
 * valores con solo velas diarias (`europe`), cuya vela del día aparece cuando cierra la sesión.
 * `undefined` antes de {@link HISTORY_START_DAY}.
 */
export function latestCompletedBarAt(kind: SessionKind, nowSec: number): LatestBar | undefined {
  let dayIndex = sessionDayAt(kind, nowSec);
  for (let i = 0; i < 12 && dayIndex >= HISTORY_START_DAY; i++, dayIndex--) {
    const session = sessionOnDay(kind, dayIndex);
    if (session && session.endSec <= nowSec) {
      return { dayIndex, session, minute: session.endSec / 60 - 1 };
    }
  }
  return undefined;
}
