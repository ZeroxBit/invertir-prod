import {
  FX_PAIRS,
  type ClosedPosition,
  type MoneyPair,
  type PortfolioCurrency,
  type PortfolioFxRate,
  type PortfolioPosition,
  type PortfolioResponse,
  type PortfolioTotals,
  type PortfolioWarning,
} from '@invertir/shared';

import { buildAllocation } from './allocation';
import { assertIsoDate } from './dates';
import {
  D,
  addNullable,
  divideNullable,
  quantityText,
  subNullable,
  sumNullable,
  toNumberOrNull,
  type Dec,
} from './decimal';
import { convertNow, pairsFor, type FxTable, type MissingRate } from './fx';
import { groupByInstrument, parseLedger } from './ledger';
import { replayInstrument, type PositionReplay } from './replay';
import type { LedgerInstrument, LedgerTransaction, PortfolioQuote } from './types';

/** Datos para calcular el portafolio. */
export interface ComputePortfolioInput {
  /** Todas las operaciones del libro (de todos los instrumentos, en cualquier orden). */
  transactions: readonly LedgerTransaction[];
  /** Los instrumentos de las operaciones. */
  instruments: readonly LedgerInstrument[];
  /** Última cotización por `instrumentId`; la que falta es un "sin dato". */
  quotes: ReadonlyMap<number, PortfolioQuote>;
  /** Tipos de cambio históricos y actuales. */
  fx: FxTable;
  /** Divisa base de los totales. */
  currency: PortfolioCurrency;
}

/** Lo que calcula {@link computePortfolio}: la respuesta de `GET /portfolio` sin los datos de entorno. */
export type PortfolioComputation = Pick<
  PortfolioResponse,
  'currency' | 'totals' | 'positions' | 'closedPositions' | 'allocation' | 'fxRates' | 'warnings'
>;

/** Lista de avisos sin repetidos. */
class WarningList {
  readonly items: PortfolioWarning[] = [];
  private readonly seen = new Set<string>();

  add(warning: PortfolioWarning): void {
    const key = `${warning.code}|${warning.symbol}|${warning.date ?? ''}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.items.push(warning);
  }
}

/** Aviso de un tipo de cambio que falta. */
function missingRateWarning({ pair, date }: MissingRate): PortfolioWarning {
  return date === null
    ? { code: 'missing_fx_rate', symbol: pair }
    : { code: 'missing_fx_rate', symbol: pair, date };
}

/** Un importe en las dos divisas, para devolverlo. */
function moneyPair(local: Dec | null, base: Dec | null): MoneyPair {
  return { local: toNumberOrNull(local), base: toNumberOrNull(base) };
}

/** `true` si la cotización sirve para calcular: precios finitos y no negativos y fecha de sesión válida. */
function usableQuote(quote: PortfolioQuote | undefined, symbol: string): quote is PortfolioQuote {
  if (quote === undefined) return false;
  if (!Number.isFinite(quote.price) || quote.price < 0) return false;
  if (!Number.isFinite(quote.previousClose)) return false;
  assertIsoDate(quote.sessionDate, `La sesión de la cotización de ${symbol}`);
  return true;
}

/** Posición abierta ya calculada, con lo que hace falta para los totales y la distribución. */
interface OpenEntry {
  instrument: LedgerInstrument;
  position: PortfolioPosition;
  valueBase: Dec | null;
  costBase: Dec | null;
  unrealizedBase: Dec | null;
}

/** Posición cerrada ya calculada. */
interface ClosedEntry {
  instrument: LedgerInstrument;
  position: ClosedPosition;
}

/**
 * Calcula el portafolio a partir de las operaciones, con costo promedio y todo en `Decimal`:
 * posiciones abiertas y cerradas, totales en la divisa base, distribución y tipos de cambio usados.
 *
 * - **Datos que faltan**: nunca se sustituyen por 0. Un precio que falta deja `null` el valor y la
 *   ganancia no realizada, pero no la realizada ni los dividendos; un tipo de cambio histórico que
 *   falta deja `null` lo que depende del costo en la base, pero lo local sigue calculándose. Un total
 *   es `null` si algún sumando lo es. Cada dato que falta se avisa una sola vez en `warnings`.
 * - **Identidad** (con todos los datos): `totalGain` = `value` − `netContributed` = `unrealizedGain` +
 *   `realizedGain` + `dividends`.
 * - **Ganancia del día**: describe la SESIÓN de la cotización (`sessionDate`). Son "de la sesión" las
 *   operaciones con fecha igual a esa; las de fecha posterior no cuentan en absoluto (ni flujos, ni
 *   unidades, ni splits). `dayGain` = (unidades al terminar la sesión) × precio + ventas de la sesión −
 *   compras de la sesión − (unidades al empezar, ajustadas por un split de la sesión) × cierre
 *   anterior; en la base, todo al tipo de cambio actual. `dayGainPercent` es `dayGain` entre (valor al
 *   cierre anterior + compras de la sesión). El valor y la no realizada siguen usando las unidades
 *   actuales. Una posición cerrada (hoy o después de la sesión) también cuenta en el total si tenía
 *   unidades u operaciones en la sesión; una cerrada de la que no hay cotización no aporta (sin
 *   cotización no se sabe cuál es la sesión).
 * - **Pesos**: el de cada posición es su valor entre el de las posiciones que tienen valor en la base
 *   (el mismo denominador que la distribución).
 *
 * @throws {RangeError} Si el libro está mal formado o no es coherente (una venta de más: valídalo antes
 * con `validateLedger`), o si una operación es de un instrumento que no está en `instruments`.
 */
export function computePortfolio(input: ComputePortfolioInput): PortfolioComputation {
  const { instruments, quotes, fx, currency } = input;
  const instrumentsById = new Map(instruments.map((instrument) => [instrument.id, instrument]));

  const warnings = new WarningList();
  const usedPairs = new Set<string>();
  const replays: PositionReplay[] = [];
  const open: OpenEntry[] = [];
  const closed: ClosedEntry[] = [];
  /** Ganancia del día (base) y su denominador, por posición con actividad. */
  const dayGains: (Dec | null)[] = [];
  const dayDenominators: (Dec | null)[] = [];

  for (const [instrumentId, transactions] of groupByInstrument(parseLedger(input.transactions))) {
    const instrument = instrumentsById.get(instrumentId);
    if (instrument === undefined) {
      throw new RangeError(
        `Hay operaciones del instrumento ${instrumentId}, que no está en la lista de instrumentos`,
      );
    }
    const { symbol, currency: quoteCurrency } = instrument.summary;
    const candidate = quotes.get(instrumentId);
    const quote = usableQuote(candidate, symbol) ? candidate : null;

    const positionWarnings = new WarningList();
    const warn = (warning: PortfolioWarning): void => {
      positionWarnings.add(warning);
      warnings.add(warning);
    };
    const onMissing = (missing: MissingRate): void => warn(missingRateWarning(missing));
    const now = (amount: Dec): Dec | null => {
      for (const pair of pairsFor(quoteCurrency, currency)) usedPairs.add(pair);
      return convertNow(amount, quoteCurrency, currency, fx, onMissing);
    };

    const replay = replayInstrument(
      transactions,
      quoteCurrency,
      currency,
      fx,
      quote === null ? null : quote.sessionDate,
      onMissing,
    );
    if (replay.oversold !== null) {
      throw new RangeError(
        `La venta ${replay.oversold.id} de ${symbol} (${replay.oversold.date}) supera lo que se tenía: el libro no es coherente`,
      );
    }
    replays.push(replay);

    const realized = moneyPair(replay.realizedLocal, replay.realizedBase);
    const dividends = moneyPair(replay.dividendsLocal, replay.dividendsBase);

    if (replay.quantity.gt(0)) {
      // --- Posición abierta ---
      for (const pair of pairsFor(quoteCurrency, currency)) usedPairs.add(pair);
      let valueLocal: Dec | null = null;
      let valueBase: Dec | null = null;
      let dayGainLocal: Dec | null = null;
      let dayGainBase: Dec | null = null;
      let dayDenominatorBase: Dec | null = null;
      if (quote === null) {
        warn({ code: 'missing_price', symbol });
      } else {
        const price = new D(quote.price);
        const session = replay.session as NonNullable<PositionReplay['session']>;
        const previousValue = session.startQuantity.times(new D(quote.previousClose));
        valueLocal = replay.quantity.times(price);
        valueBase = now(valueLocal);
        // La ganancia del día describe la sesión de la cotización: usa las unidades con las que
        // terminó esa sesión, no las de ahora (las operaciones posteriores no cuentan).
        dayGainLocal = session.endQuantity
          .times(price)
          .plus(session.sells)
          .minus(session.buys)
          .minus(previousValue);
        dayGainBase = now(dayGainLocal);
        dayDenominatorBase = now(previousValue.plus(session.buys));
      }
      dayGains.push(dayGainBase);
      dayDenominators.push(dayDenominatorBase);

      const unrealizedLocal = valueLocal === null ? null : valueLocal.minus(replay.costLocal);
      const unrealizedBase = subNullable(valueBase, replay.costBase);
      const totalLocal =
        unrealizedLocal === null
          ? null
          : unrealizedLocal.plus(replay.realizedLocal).plus(replay.dividendsLocal);
      const totalBase = addNullable(
        addNullable(unrealizedBase, replay.realizedBase),
        replay.dividendsBase,
      );

      open.push({
        instrument,
        valueBase,
        costBase: replay.costBase,
        unrealizedBase,
        position: {
          instrument: instrument.summary,
          quantity: quantityText(replay.quantity),
          averageCost: toNumberOrNull(replay.costLocal.div(replay.quantity)),
          price: quote === null ? null : quote.price,
          priceAt: quote === null ? null : quote.at,
          cost: moneyPair(replay.costLocal, replay.costBase),
          value: moneyPair(valueLocal, valueBase),
          unrealizedGain: moneyPair(unrealizedLocal, unrealizedBase),
          dayGain: moneyPair(dayGainLocal, dayGainBase),
          realizedGain: realized,
          dividends,
          totalGain: moneyPair(totalLocal, totalBase),
          unrealizedGainPercent: toNumberOrNull(divideNullable(unrealizedBase, replay.costBase)),
          dayGainPercent: toNumberOrNull(divideNullable(dayGainBase, dayDenominatorBase)),
          weight: null,
          warnings: positionWarnings.items,
        },
      });
      continue;
    }

    // --- Posición cerrada (o sin nada que enseñar) ---
    if (!replay.hasActivity) continue;
    const totalLocal = replay.realizedLocal.plus(replay.dividendsLocal);
    const totalBase = addNullable(replay.realizedBase, replay.dividendsBase);
    closed.push({
      instrument,
      position: {
        instrument: instrument.summary,
        realizedGain: realized,
        dividends,
        totalGain: moneyPair(totalLocal, totalBase),
        closedAt: replay.closedAt ?? replay.lastDate,
      },
    });
    // Cerrada (hoy o después de la sesión): si tenía unidades o hubo operaciones en la sesión de la
    // cotización, esa sesión cuenta en la ganancia del día total.
    const session = replay.session;
    if (quote !== null && session !== null) {
      const idle =
        session.startQuantity.isZero() &&
        session.endQuantity.isZero() &&
        session.buys.isZero() &&
        session.sells.isZero();
      if (!idle) {
        const price = new D(quote.price);
        const previousValue = session.startQuantity.times(new D(quote.previousClose));
        dayGains.push(
          now(
            session.endQuantity
              .times(price)
              .plus(session.sells)
              .minus(session.buys)
              .minus(previousValue),
          ),
        );
        dayDenominators.push(now(previousValue.plus(session.buys)));
      }
    }
  }

  // --- Pesos y distribución ---
  const allocation = buildAllocation(
    open.map(({ instrument, valueBase }) => ({ instrument, valueBase })),
  );
  const weightOf = new Map(allocation.byInstrument.map((slice) => [slice.key, slice.weight]));
  for (const entry of open) {
    entry.position.weight =
      entry.valueBase === null ? null : (weightOf.get(entry.instrument.summary.symbol) ?? null);
  }

  // --- Orden de las listas ---
  open.sort((a, b) => {
    if (a.valueBase !== null && b.valueBase !== null) {
      const byValue = b.valueBase.comparedTo(a.valueBase);
      if (byValue !== 0) return byValue;
    } else if (a.valueBase !== null || b.valueBase !== null) {
      return a.valueBase === null ? 1 : -1;
    }
    return compareText(a.instrument.summary.symbol, b.instrument.summary.symbol);
  });
  closed.sort(
    (a, b) =>
      compareText(b.position.closedAt, a.position.closedAt) ||
      compareText(a.instrument.summary.symbol, b.instrument.summary.symbol),
  );

  // --- Totales (en Decimal; a `number` solo al devolver) ---
  const bought = sumNullable(replays.map((replay) => replay.boughtBase));
  const realizedGain = sumNullable(replays.map((replay) => replay.realizedBase));
  const dividends = sumNullable(replays.map((replay) => replay.dividendsBase));
  const unrealizedGain = sumNullable(open.map((entry) => entry.unrealizedBase));
  const totalGain = addNullable(addNullable(unrealizedGain, realizedGain), dividends);
  const dayGain = sumNullable(dayGains);
  const totals: PortfolioTotals = {
    value: toNumberOrNull(sumNullable(open.map((entry) => entry.valueBase))),
    cost: toNumberOrNull(sumNullable(open.map((entry) => entry.costBase))),
    netContributed: toNumberOrNull(sumNullable(replays.map((replay) => replay.netContributedBase))),
    unrealizedGain: toNumberOrNull(unrealizedGain),
    realizedGain: toNumberOrNull(realizedGain),
    dividends: toNumberOrNull(dividends),
    totalGain: toNumberOrNull(totalGain),
    totalGainPercent: toNumberOrNull(divideNullable(totalGain, bought)),
    dayGain: toNumberOrNull(dayGain),
    dayGainPercent: toNumberOrNull(divideNullable(dayGain, sumNullable(dayDenominators))),
  };

  // --- Tipos de cambio usados ---
  const fxRates: PortfolioFxRate[] = [];
  for (const pair of FX_PAIRS) {
    const rate = usedPairs.has(pair) ? fx.current(pair) : null;
    if (rate !== null) fxRates.push({ pair, rate: rate.rate, at: rate.at, source: rate.source });
  }

  return {
    currency,
    totals,
    positions: open.map((entry) => entry.position),
    closedPositions: closed.map((entry) => entry.position),
    allocation,
    fxRates,
    warnings: warnings.items,
  };
}

/** Compara dos textos por orden alfabético simple (sin depender de la configuración regional). */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
