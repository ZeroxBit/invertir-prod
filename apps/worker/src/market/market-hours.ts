import type { InstrumentType } from '@invertir/shared';

/**
 * Horarios de mercado del worker.
 *
 * - `equity`: acciones y ETF de EE.UU., sesión regular de la NYSE: de lunes a viernes de 9:30 a
 *   16:00 (America/New_York, con su cambio de horario de verano). Los festivos se ignoran.
 * - `forex`: divisas, de lunes a viernes en días UTC (24 horas).
 * - `crypto`: criptomonedas, siempre abierto.
 */
export type MarketKind = 'equity' | 'forex' | 'crypto';

const NY_TIME_ZONE = 'America/New_York';
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/** Apertura (9:30) y cierre (16:00) de la sesión regular, en minutos desde la medianoche local. */
const EQUITY_OPEN_MINUTE = 9 * 60 + 30;
const EQUITY_CLOSE_MINUTE = 16 * 60;

const nyFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: NY_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

/** Fecha y hora locales de Nueva York en un instante. */
interface NyClock {
  year: number;
  /** 1 a 12. */
  month: number;
  day: number;
  /** 0 = domingo, 6 = sábado. */
  weekday: number;
  /** Minutos desde la medianoche local. */
  minuteOfDay: number;
  /** Desfase de Nueva York respecto a UTC en ese instante, en milisegundos (negativo). */
  offsetMs: number;
}

function nyClock(at: Date): NyClock {
  const parts: Record<string, number> = {};
  for (const part of nyFormat.formatToParts(at)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  const year = parts.year as number;
  const month = parts.month as number;
  const day = parts.day as number;
  const hour = parts.hour as number;
  const minute = parts.minute as number;
  const second = parts.second as number;
  // Lo que marca el reloj de Nueva York, leído como si fuera UTC, menos el instante real.
  const localAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const atSeconds = Math.floor(at.getTime() / 1000) * 1000;
  return {
    year,
    month,
    day,
    weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    minuteOfDay: hour * 60 + minute,
    offsetMs: localAsUtc - atSeconds,
  };
}

function isWeekday(weekday: number): boolean {
  return weekday >= 1 && weekday <= 5;
}

/** Tipo de mercado de un tipo de instrumento (lo que no es divisa ni cripto sigue la sesión NYSE). */
export function marketKindOf(type: InstrumentType): MarketKind {
  if (type === 'forex') return 'forex';
  if (type === 'crypto') return 'crypto';
  return 'equity';
}

/** Indica si el mercado está abierto en un instante. */
export function isMarketOpen(kind: MarketKind, at: Date): boolean {
  switch (kind) {
    case 'crypto':
      return true;
    case 'forex':
      return isWeekday(at.getUTCDay());
    case 'equity': {
      const clock = nyClock(at);
      return (
        isWeekday(clock.weekday) &&
        clock.minuteOfDay >= EQUITY_OPEN_MINUTE &&
        clock.minuteOfDay < EQUITY_CLOSE_MINUTE
      );
    }
  }
}

/** Instante UTC de las 16:00 de Nueva York de un día local. */
function equityCloseOn(year: number, month: number, day: number): Date {
  // A las 17:00 UTC en Nueva York son las 12:00 o las 13:00: lejos de los cambios de horario (2:00).
  const noon = new Date(Date.UTC(year, month - 1, day, 17));
  const { offsetMs } = nyClock(noon);
  return new Date(Date.UTC(year, month - 1, day, 16) - offsetMs);
}

/**
 * Último cierre de sesión anterior o igual a un instante, o `undefined` si el mercado no cierra
 * nunca (cripto). Es el cierre de las 16:00 (Nueva York) del último día hábil, y el de las divisas,
 * las 00:00 UTC del último sábado.
 */
export function lastMarketClose(kind: MarketKind, at: Date): Date | undefined {
  switch (kind) {
    case 'crypto':
      return undefined;
    case 'forex': {
      // Las divisas cierran el sábado a las 00:00 UTC (fin del viernes).
      const startOfDay = Math.floor(at.getTime() / DAY_MS) * DAY_MS;
      const weekday = at.getUTCDay();
      const daysSinceSaturday = (weekday + 1) % 7;
      return new Date(startOfDay - daysSinceSaturday * DAY_MS);
    }
    case 'equity': {
      const clock = nyClock(at);
      let day = new Date(Date.UTC(clock.year, clock.month - 1, clock.day));
      for (let i = 0; i < 10; i++) {
        if (isWeekday(day.getUTCDay())) {
          const close = equityCloseOn(
            day.getUTCFullYear(),
            day.getUTCMonth() + 1,
            day.getUTCDate(),
          );
          if (close.getTime() <= at.getTime()) return close;
        }
        day = new Date(day.getTime() - DAY_MS);
      }
      return undefined;
    }
  }
}

/** Entrada de {@link shouldSyncIntraday}. */
export interface IntradayCheck {
  kind: MarketKind;
  /** Inicio de la última vela de 1 minuto guardada; `null` si no hay ninguna. */
  lastCandle: Date | null;
  at: Date;
  /** Cierre de sesión (ms Unix) para el que ya se hizo la pasada final, si la hubo. */
  finalPassDoneFor?: number | undefined;
}

/**
 * Decide si toca sincronizar las velas de 1 minuto de un símbolo:
 *
 * - con el mercado abierto, sí;
 * - con el mercado cerrado, solo una "pasada final" tras el cierre, y únicamente si falta la última
 *   vela de la sesión (la última guardada empezó antes del último minuto de la sesión) y esa
 *   pasada no se hizo ya para ese cierre;
 * - si no hay ninguna vela guardada, no: de la carga inicial se encarga `backfill`.
 */
export function shouldSyncIntraday(check: IntradayCheck): boolean {
  if (check.lastCandle === null) return false;
  if (isMarketOpen(check.kind, check.at)) return true;
  const close = lastMarketClose(check.kind, check.at);
  if (close === undefined) return false;
  if (check.finalPassDoneFor === close.getTime()) return false;
  return check.lastCandle.getTime() < close.getTime() - MINUTE_MS;
}

/** Entrada de {@link needsFinalQuotePass}. */
export interface FinalQuoteCheck {
  kind: MarketKind;
  /** Cuándo se guardó la última cotización del símbolo (`updated_at`); `null` si no hay ninguna. */
  lastWritten: Date | null;
  at: Date;
  /** Cierre de sesión (ms Unix) para el que ya se hizo la pasada final, si la hubo. */
  finalPassDoneFor?: number | undefined;
}

/**
 * Decide si toca la pasada final de cotizaciones de un símbolo: UNA consulta con el mercado cerrado,
 * para que lo guardado sea la cotización del último cierre.
 *
 * - Acciones y ETF (`equity`): tras el cierre de la sesión de EE.UU., si la cotización guardada es
 *   anterior al cierre (la última cotización de la sesión pudo ser de 15 minutos antes con el plan
 *   gratuito), o si no hay ninguna guardada. Esto último cubre un símbolo recién seguido, o tras
 *   `market-data:reset`, con la bolsa cerrada: sin ella la portada y el portafolio estarían vacíos
 *   hasta la apertura, y sin cotización el portafolio no puede valorar la posición.
 * - Divisas (`forex`): solo si no hay ninguna cotización guardada (el fin de semana, con el mercado
 *   cerrado): recibe la del último cierre. Con una guardada no hace falta: el sondeo del viernes la
 *   dejó al final de la sesión.
 * - Cripto: nunca (no cierra).
 *
 * En todos los casos el mercado debe estar cerrado y la pasada no haberse hecho ya para este cierre
 * (`finalPassDoneFor`): es UNA por cierre, no se repite en cada sondeo aunque el proveedor no
 * devuelva la cotización. La cotización guardada tras el cierre es la final, así que reiniciar el
 * worker por la tarde tampoco la repite.
 */
export function needsFinalQuotePass(check: FinalQuoteCheck): boolean {
  if (check.kind === 'crypto' || isMarketOpen(check.kind, check.at)) return false;
  const close = lastMarketClose(check.kind, check.at);
  if (close === undefined) return false;
  if (check.finalPassDoneFor === close.getTime()) return false;
  if (check.lastWritten === null) return true;
  return check.kind === 'equity' && check.lastWritten.getTime() < close.getTime();
}

/** Medianoche UTC (inicio del día UTC) de un instante. */
export function startOfUtcDay(at: Date): Date {
  return new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);
}
