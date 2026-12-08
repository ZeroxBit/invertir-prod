import {
  majorCurrency,
  type PortfolioCurrency,
  type PortfolioHistoryPoint,
} from '@invertir/shared';

import { assertIsoDate, dayNumber, lowerBound } from './dates';
import { D, ONE, ZERO, addNullable, toNumberOrNull, type Dec } from './decimal';
import { convertAt, type FxTable } from './fx';
import { groupByInstrument, parseLedger, stepQuantity, type ParsedTransaction } from './ledger';
import type { DailyClose, LedgerInstrument, LedgerTransaction } from './types';

/** Antigüedad máxima, en días naturales, del cierre de un instrumento para valorar una fecha. */
export const HISTORY_MAX_PRICE_AGE_DAYS = 10;

/** Datos para calcular la serie histórica del portafolio. */
export interface ComputeHistoryInput {
  /** Todas las operaciones del libro (de todos los instrumentos, en cualquier orden). */
  transactions: readonly LedgerTransaction[];
  /** Los instrumentos de las operaciones. */
  instruments: readonly LedgerInstrument[];
  /** Cierres diarios por `instrumentId`, en orden ascendente de fecha. */
  closes: ReadonlyMap<number, readonly DailyClose[]>;
  /** Tipos de cambio históricos. */
  fx: FxTable;
  /** Divisa base de los valores. */
  currency: PortfolioCurrency;
  /** Primera fecha de la serie (`YYYY-MM-DD`); `null` empieza en la primera operación. */
  from: string | null;
  /** Última fecha de la serie (`YYYY-MM-DD`, inclusive). */
  to: string;
  /** Punto actual (con la cotización de ahora); si se pasa, es el último punto de la serie. */
  current?: PortfolioHistoryPoint;
}

/** Datos de un instrumento para valorarlo día a día, con punteros que solo avanzan. */
interface Timeline {
  /** Divisa principal del instrumento (`GBP` para `GBX`) y unidades de la de cotización por una de ella. */
  major: string;
  divisor: Dec;
  /** Cantidad al FINAL de cada fecha con operaciones (en unidades de ese momento). */
  changeDates: string[];
  changeQuantities: Dec[];
  /** Fechas de los splits y, por posición, el producto de `splitTo` y de `splitFrom` de los splits AJUSTADOS desde ese hasta el último. */
  splitDates: string[];
  suffixTo: Dec[];
  suffixFrom: Dec[];
  /** Cierres válidos, su número de día y su valor como `Decimal` (se crea al usarlo). */
  closes: DailyClose[];
  closeDays: number[];
  closeDecimals: (Dec | undefined)[];
  /** Punteros: última cantidad con fecha ≤ la actual, primer split posterior y último cierre ≤. */
  changeIndex: number;
  splitIndex: number;
  closeIndex: number;
  /** Cantidad efectiva calculada para (`changeIndex`, `splitIndex`), para no repetirla. */
  effective: Dec | null;
  effectiveChange: number;
  effectiveSplit: number;
}

/**
 * Decide si los cierres de un instrumento están ajustados por un split, con los propios datos:
 * `r` = último cierre anterior al split / primer cierre en la fecha del split o después. Si `ln(r)` está
 * más cerca de `ln(splitTo / splitFrom)` que de 0, las velas NO están ajustadas (el precio cayó de
 * verdad). Sin velas a un lado, se suponen ajustadas.
 */
function closesAreAdjusted(
  closes: readonly DailyClose[],
  splitDate: string,
  splitFrom: number,
  splitTo: number,
): boolean {
  const index = lowerBound(closes, splitDate, (close) => close.date);
  if (index === 0 || index >= closes.length) return true;
  const before = (closes[index - 1] as DailyClose).close;
  const after = (closes[index] as DailyClose).close;
  const logR = Math.log(before / after);
  const logRatio = Math.log(splitTo / splitFrom);
  return !(Math.abs(logR - logRatio) < Math.abs(logR));
}

/** Filtra los cierres inutilizables y comprueba que estén en orden. */
function cleanCloses(
  instrumentId: number,
  source: readonly DailyClose[] | undefined,
): DailyClose[] {
  if (source === undefined) return [];
  const closes = source.filter((entry) => Number.isFinite(entry.close) && entry.close > 0);
  for (let i = 0; i < closes.length; i++) {
    const entry = closes[i] as DailyClose;
    assertIsoDate(entry.date, `La fecha de un cierre del instrumento ${instrumentId}`);
    if (i > 0 && entry.date < (closes[i - 1] as DailyClose).date) {
      throw new RangeError(
        `Los cierres del instrumento ${instrumentId} no están en orden ascendente de fecha`,
      );
    }
  }
  return closes;
}

/** Prepara el seguimiento día a día de un instrumento. */
function buildTimeline(
  transactions: readonly ParsedTransaction[],
  instrument: LedgerInstrument,
  source: readonly DailyClose[] | undefined,
): Timeline {
  const { currency: major, divisor } = majorCurrency(instrument.summary.currency);
  const closes = cleanCloses(instrument.id, source);

  const changeDates: string[] = [];
  const changeQuantities: Dec[] = [];
  const splitDates: string[] = [];
  const splitTo: Dec[] = [];
  const splitFrom: Dec[] = [];
  let quantity: Dec = ZERO;
  for (const tx of transactions) {
    quantity = stepQuantity(quantity, tx).quantity;
    if (tx.type === 'dividend') continue;
    if (changeDates[changeDates.length - 1] === tx.date) {
      changeQuantities[changeQuantities.length - 1] = quantity;
    } else {
      changeDates.push(tx.date);
      changeQuantities.push(quantity);
    }
    if (tx.type === 'split') {
      const adjusted = closesAreAdjusted(closes, tx.date, tx.splitFrom, tx.splitTo);
      splitDates.push(tx.date);
      splitTo.push(adjusted ? new D(tx.splitTo) : ONE);
      splitFrom.push(adjusted ? new D(tx.splitFrom) : ONE);
    }
  }
  // Sufijos: lo que hay que multiplicar la cantidad de una fecha por los splits posteriores.
  const suffixTo: Dec[] = new Array<Dec>(splitDates.length + 1).fill(ONE);
  const suffixFrom: Dec[] = new Array<Dec>(splitDates.length + 1).fill(ONE);
  for (let i = splitDates.length - 1; i >= 0; i--) {
    suffixTo[i] = (suffixTo[i + 1] as Dec).times(splitTo[i] as Dec);
    suffixFrom[i] = (suffixFrom[i + 1] as Dec).times(splitFrom[i] as Dec);
  }

  return {
    major,
    divisor: new D(divisor),
    changeDates,
    changeQuantities,
    splitDates,
    suffixTo,
    suffixFrom,
    closes,
    closeDays: closes.map((entry) => dayNumber(entry.date)),
    closeDecimals: new Array<Dec | undefined>(closes.length).fill(undefined),
    changeIndex: -1,
    splitIndex: 0,
    closeIndex: -1,
    effective: null,
    effectiveChange: -2,
    effectiveSplit: -2,
  };
}

/** Avanza los punteros del instrumento hasta la fecha (las fechas llegan en orden ascendente). */
function advance(timeline: Timeline, date: string): void {
  const { changeDates, splitDates, closes } = timeline;
  while (
    timeline.changeIndex + 1 < changeDates.length &&
    (changeDates[timeline.changeIndex + 1] as string) <= date
  ) {
    timeline.changeIndex++;
  }
  while (
    timeline.splitIndex < splitDates.length &&
    (splitDates[timeline.splitIndex] as string) <= date
  ) {
    timeline.splitIndex++;
  }
  while (
    timeline.closeIndex + 1 < closes.length &&
    (closes[timeline.closeIndex + 1] as DailyClose).date <= date
  ) {
    timeline.closeIndex++;
  }
}

/** Unidades, en la divisa principal por unidad de cotización, que valen los cierres: cantidad × splits posteriores / divisor. */
function effectiveQuantity(timeline: Timeline): Dec {
  if (
    timeline.effective === null ||
    timeline.effectiveChange !== timeline.changeIndex ||
    timeline.effectiveSplit !== timeline.splitIndex
  ) {
    const quantity = timeline.changeQuantities[timeline.changeIndex] as Dec;
    const to = timeline.suffixTo[timeline.splitIndex] as Dec;
    const from = timeline.suffixFrom[timeline.splitIndex] as Dec;
    timeline.effective = quantity.times(to).div(from.times(timeline.divisor));
    timeline.effectiveChange = timeline.changeIndex;
    timeline.effectiveSplit = timeline.splitIndex;
  }
  return timeline.effective;
}

/**
 * Fechas de la serie: las del rango con vela de algún instrumento que se tenga ese día (al final de
 * la jornada) y las que tienen operaciones.
 */
function seriesDates(
  timelines: readonly Timeline[],
  transactions: readonly ParsedTransaction[],
  start: string,
  end: string,
): string[] {
  const dates = new Set<string>();
  for (const tx of transactions) {
    if (tx.date >= start && tx.date <= end) dates.add(tx.date);
  }
  for (const timeline of timelines) {
    const { changeDates, changeQuantities, closes } = timeline;
    for (let k = 0; k < changeDates.length; k++) {
      if (!(changeQuantities[k] as Dec).gt(0)) continue;
      const segmentStart = changeDates[k] as string;
      const segmentEnd = changeDates[k + 1] ?? null;
      let index = lowerBound(closes, segmentStart > start ? segmentStart : start, (c) => c.date);
      for (; index < closes.length; index++) {
        const date = (closes[index] as DailyClose).date;
        if (date > end || (segmentEnd !== null && date >= segmentEnd)) break;
        dates.add(date);
      }
    }
  }
  return [...dates].sort();
}

/**
 * Serie histórica del valor del portafolio y del capital neto aportado, en la divisa base.
 *
 * Hay un punto por cada fecha del rango con vela de algún instrumento que se tenga ese día, más las
 * fechas con operaciones.
 *
 * - **Precio**: el último cierre de cada instrumento en esa fecha o antes, con
 *   {@link HISTORY_MAX_PRICE_AGE_DAYS} días naturales de antigüedad como máximo. Si falta el de algún
 *   instrumento con posición (o un tipo de cambio), `value` es `null` en ese punto. Sin nada en
 *   cartera, `value` es 0.
 * - **Tipo de cambio**: el cierre diario de cada fecha (`FxTable.rateAt`).
 * - **Capital neto aportado**: acumulado, incluidas las operaciones anteriores a `from`; cada una a su
 *   tipo de cambio (el de la operación si lo trae). Es `null` desde la primera operación a la que le
 *   falte un tipo de cambio.
 * - **Splits**: normalmente las velas vienen ajustadas por split (los precios anteriores ya vienen
 *   divididos), así que la cantidad de cada fecha se multiplica por los splits POSTERIORES. Pero
 *   algunas fuentes no ajustan: para cada split se decide con los propios cierres (ver
 *   {@link closesAreAdjusted}) y, si no están ajustados, ese split no multiplica.
 * - **Punto actual**: si se pasa `current`, es el último punto (sustituye al de esa fecha, y a los
 *   posteriores, si existen).
 *
 * Cuesta O(operaciones + fechas × instrumentos): no recorre las operaciones en cada fecha.
 *
 * @throws {RangeError} Si el libro o los cierres están mal formados, o una operación es de un
 * instrumento que no está en `instruments`.
 */
export function computeHistory(input: ComputeHistoryInput): PortfolioHistoryPoint[] {
  const { instruments, closes, fx, currency, from, to, current } = input;
  if (from !== null) assertIsoDate(from, 'El inicio del histórico');
  assertIsoDate(to, 'El fin del histórico');
  if (current !== undefined) assertIsoDate(current.date, 'La fecha del punto actual');

  const instrumentsById = new Map(instruments.map((instrument) => [instrument.id, instrument]));
  const transactions = parseLedger(input.transactions);
  const first = transactions[0];
  const points: PortfolioHistoryPoint[] = [];

  if (first !== undefined) {
    const timelines: Timeline[] = [];
    for (const [instrumentId, group] of groupByInstrument(transactions)) {
      const instrument = instrumentsById.get(instrumentId);
      if (instrument === undefined) {
        throw new RangeError(
          `Hay operaciones del instrumento ${instrumentId}, que no está en la lista de instrumentos`,
        );
      }
      timelines.push(buildTimeline(group, instrument, closes.get(instrumentId)));
    }

    // Aportación de cada operación a lo aportado, en la base (null si falta un tipo de cambio).
    const contributions = transactions.map((tx): Dec | null => {
      if (tx.type === 'split') return ZERO;
      const instrument = instrumentsById.get(tx.instrumentId) as LedgerInstrument;
      const amount =
        tx.type === 'buy'
          ? tx.quantity.times(tx.price).plus(tx.fee)
          : tx.type === 'sell'
            ? tx.quantity.times(tx.price).minus(tx.fee).neg()
            : tx.amount.minus(tx.fee).neg();
      return convertAt(
        amount,
        instrument.summary.currency,
        tx.date,
        tx.fxRate,
        currency,
        fx,
        () => {},
      );
    });

    const dates = seriesDates(timelines, transactions, from ?? first.date, to);
    let contributed: Dec | null = ZERO;
    let next = 0;
    for (const date of dates) {
      while (next < transactions.length && (transactions[next] as ParsedTransaction).date <= date) {
        contributed = addNullable(contributed, contributions[next] as Dec | null);
        next++;
      }
      points.push({
        date,
        value: toNumberOrNull(valueAt(timelines, date, currency, fx)),
        netContributed: toNumberOrNull(contributed),
      });
    }
  }

  if (current !== undefined) {
    while (
      points.length > 0 &&
      (points[points.length - 1] as PortfolioHistoryPoint).date >= current.date
    ) {
      points.pop();
    }
    points.push({
      date: current.date,
      value: current.value,
      netContributed: current.netContributed,
    });
  }
  return points;
}

/**
 * Valor del portafolio en una fecha, en la divisa base: `0` si no se tiene nada y `null` si falta un
 * precio o un tipo de cambio. Las fechas deben llegar en orden ascendente (los punteros solo avanzan).
 */
function valueAt(
  timelines: readonly Timeline[],
  date: string,
  currency: PortfolioCurrency,
  fx: FxTable,
): Dec | null {
  const today = dayNumber(date);
  /** Valor por divisa principal. */
  const byMajor = new Map<string, Dec>();
  let held = false;
  let complete = true;
  for (const timeline of timelines) {
    advance(timeline, date);
    if (timeline.changeIndex < 0 || !(timeline.changeQuantities[timeline.changeIndex] as Dec).gt(0))
      continue;
    held = true;
    if (!complete) continue;
    const index = timeline.closeIndex;
    if (index < 0 || today - (timeline.closeDays[index] as number) > HISTORY_MAX_PRICE_AGE_DAYS) {
      complete = false;
      continue;
    }
    const price = (timeline.closeDecimals[index] ??= new D(
      (timeline.closes[index] as DailyClose).close,
    ));
    const value = effectiveQuantity(timeline).times(price);
    byMajor.set(timeline.major, (byMajor.get(timeline.major) ?? ZERO).plus(value));
  }
  if (!held) return ZERO;
  if (!complete) return null;

  let total: Dec = ZERO;
  for (const [major, amount] of byMajor) {
    if (major === 'USD') {
      total = total.plus(amount);
      continue;
    }
    const rate = fx.rateAt(`${major}/USD`, date);
    if (rate === null) return null;
    total = total.plus(amount.times(new D(rate)));
  }
  if (currency === 'USD') return total;
  const rate = fx.rateAt(`USD/${currency}`, date);
  return rate === null ? null : total.times(new D(rate));
}
