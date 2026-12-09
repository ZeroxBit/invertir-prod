import type { InstrumentType } from '@invertir/shared';
import { formatSessionDate, inferInstrumentType, toDate, type DateInput } from './format';
import { LocalTime } from './local-time';

/** Lo que se sabe del instrumento para decidir cómo se enseña la hora de su cotización. */
export interface QuoteTimeContext {
  symbol?: string;
  type?: InstrumentType;
  /**
   * `true` si se sabe que el instrumento solo tiene datos diarios (`InstrumentDetail.intraday` es
   * `false`: los ETF irlandeses) y `false` si se sabe que tiene datos intradía. Sin dato (`undefined`)
   * se deduce de la propia hora.
   */
  dailyOnly?: boolean;
}

const DAY_MS = 86_400_000;

/**
 * `true` si la hora de la cotización no es un momento sino una SESIÓN: los instrumentos con solo
 * velas diarias (CSPX.L, EXUS.DE…) guardan siempre las 00:00:00 UTC del día de la sesión. En una
 * zona al oeste de Greenwich (México) eso se leería como "18:00 del día anterior".
 *
 * Sin `dailyOnly`, se considera una sesión toda hora que sea justo medianoche UTC, salvo en divisas y
 * cripto, que cotizan las 24 horas y sí pueden tener esa hora de verdad.
 */
export function isSessionOnlyTime(value: DateInput, context: QuoteTimeContext = {}): boolean {
  const date = toDate(value);
  if (!date || date.getTime() % DAY_MS !== 0) return false;
  if (context.dailyOnly !== undefined) return context.dailyOnly;
  const kind = context.type ?? inferInstrumentType(context.symbol);
  return kind !== 'forex' && kind !== 'crypto';
}

export interface QuoteTimeProps extends QuoteTimeContext {
  /** Hora de la cotización (`Quote.updatedAt`, `lastEvaluatedAt`, `priceAt`…) en ISO 8601. */
  iso: DateInput;
  className?: string;
}

/**
 * Hora de una COTIZACIÓN. Normalmente es la hora local del navegador ({@link LocalTime}); si solo
 * es la sesión (ver {@link isSessionOnlyTime}) muestra únicamente la fecha de la sesión, en UTC
 * (`30 nov 2026`), como las velas diarias.
 */
export function QuoteTime({ iso, className, ...context }: QuoteTimeProps) {
  if (!isSessionOnlyTime(iso, context)) return <LocalTime iso={iso} className={className} />;
  return (
    <time dateTime={toDate(iso)?.toISOString()} className={className}>
      {formatSessionDate(iso)}
    </time>
  );
}
