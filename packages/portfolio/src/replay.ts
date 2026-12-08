import type { PortfolioCurrency } from '@invertir/shared';

import { ONE, ZERO, addNullable, subNullable, type Dec } from './decimal';
import { convertAt, type FxTable, type MissingRateHandler } from './fx';
import { stepQuantity, type ParsedTransaction } from './ledger';

/**
 * Lo que pasó en la SESIÓN de la cotización (la de `sessionDate`) con una posición, para la ganancia
 * del día. Las operaciones de fecha posterior a la sesión no cuentan: ocurrieron después de ella.
 */
export interface SessionActivity {
  /** Unidades al empezar la sesión, ajustadas por los splits de la sesión (en unidades de después del split). */
  startQuantity: Dec;
  /** Unidades al terminar la sesión (tras las operaciones de esa fecha, y sin las posteriores). */
  endQuantity: Dec;
  /** Compras de la sesión (cantidad por precio, sin comisión), en la divisa del instrumento. */
  buys: Dec;
  /** Ventas de la sesión (cantidad por precio, sin comisión), en la divisa del instrumento. */
  sells: Dec;
}

/**
 * Resultado de reproducir las operaciones de un instrumento con el método de costo promedio. Los
 * importes `...Base` son `null` cuando falta un tipo de cambio histórico del que dependen; los
 * `...Local` nunca faltan.
 */
export interface PositionReplay {
  instrumentId: number;
  /** Unidades que se tienen. */
  quantity: Dec;
  /** Costo de lo que se tiene, en la divisa del instrumento. */
  costLocal: Dec;
  /** Costo de lo que se tiene, en la divisa base (cada compra a su tipo de cambio). */
  costBase: Dec | null;
  /** Total comprado (con comisiones), en la divisa del instrumento. */
  boughtLocal: Dec;
  /** Total comprado (con comisiones), en la divisa base. */
  boughtBase: Dec | null;
  /** Ganancia realizada acumulada. */
  realizedLocal: Dec;
  realizedBase: Dec | null;
  /** Dividendos netos acumulados. */
  dividendsLocal: Dec;
  dividendsBase: Dec | null;
  /** Compras menos ventas netas y dividendos netos, en la base. */
  netContributedBase: Dec | null;
  /** Fecha de la última venta que dejó la posición en 0, o `null` si no se ha cerrado nunca. */
  closedAt: string | null;
  /** `true` si tiene alguna operación que no sea un split. */
  hasActivity: boolean;
  /** Fecha de la última operación. */
  lastDate: string;
  /** Primera venta que superó lo que se tenía, o `null` si el libro es coherente. */
  oversold: ParsedTransaction | null;
  /** Actividad de la sesión de la cotización; solo si se pidió una `sessionDate`. */
  session: SessionActivity | null;
}

/**
 * Reproduce, en orden, las operaciones de UN instrumento (ya ordenadas) con costo promedio:
 *
 * - Compra: el costo suma `cantidad × precio + comisión`.
 * - Venta: ingreso = `cantidad × precio − comisión`; realizada = ingreso − costo promedio × cantidad.
 *   Si queda menos de 1e-9 unidades, la posición se cierra con cantidad 0 y TODO el costo restante
 *   entra en la realizada.
 * - Dividendo: neto = importe − comisión.
 * - Split: la cantidad cambia; el costo total no.
 *
 * Lleva en paralelo el costo en la divisa del instrumento y en la base (cada operación convertida con
 * su fecha), de modo que la ganancia en la base incluye el efecto del tipo de cambio. Si falta un
 * tipo de cambio, lo que depende de él queda en `null` (y se avisa por `onMissing`); lo local sigue.
 * Al cerrarse una posición, el costo vuelve a empezar de cero.
 *
 * @param sessionDate Fecha de la sesión de la cotización: las operaciones con esa fecha son "de la
 * sesión" (y las posteriores no cuentan para la ganancia del día). `null` si no hace falta.
 */
export function replayInstrument(
  transactions: readonly ParsedTransaction[],
  currency: string,
  base: PortfolioCurrency,
  fx: FxTable,
  sessionDate: string | null,
  onMissing: MissingRateHandler,
): PositionReplay {
  const first = transactions[0];
  const replay: PositionReplay = {
    instrumentId: first === undefined ? 0 : first.instrumentId,
    quantity: ZERO,
    costLocal: ZERO,
    costBase: ZERO,
    boughtLocal: ZERO,
    boughtBase: ZERO,
    realizedLocal: ZERO,
    realizedBase: ZERO,
    dividendsLocal: ZERO,
    dividendsBase: ZERO,
    netContributedBase: ZERO,
    closedAt: null,
    hasActivity: false,
    lastDate: first === undefined ? '' : first.date,
    oversold: null,
    session: null,
  };

  const toBase = (amount: Dec, tx: ParsedTransaction): Dec | null =>
    convertAt(amount, currency, tx.date, tx.fxRate, base, fx, onMissing);

  let quantityAtStart: Dec | null = null;
  let quantityAtEnd: Dec | null = null;
  let splitInSession: Dec = ONE;
  let buysInSession: Dec = ZERO;
  let sellsInSession: Dec = ZERO;

  for (const tx of transactions) {
    const inSession = sessionDate !== null && tx.date === sessionDate;
    if (sessionDate !== null) {
      if (quantityAtStart === null && tx.date >= sessionDate) quantityAtStart = replay.quantity;
      if (quantityAtEnd === null && tx.date > sessionDate) quantityAtEnd = replay.quantity;
    }
    replay.lastDate = tx.date;

    switch (tx.type) {
      case 'buy': {
        const cost = tx.quantity.times(tx.price).plus(tx.fee);
        const costBase = toBase(cost, tx);
        replay.quantity = stepQuantity(replay.quantity, tx).quantity;
        replay.costLocal = replay.costLocal.plus(cost);
        replay.costBase = addNullable(replay.costBase, costBase);
        replay.boughtLocal = replay.boughtLocal.plus(cost);
        replay.boughtBase = addNullable(replay.boughtBase, costBase);
        replay.netContributedBase = addNullable(replay.netContributedBase, costBase);
        replay.hasActivity = true;
        if (inSession) buysInSession = buysInSession.plus(tx.quantity.times(tx.price));
        break;
      }
      case 'sell': {
        const available = replay.quantity;
        const step = stepQuantity(available, tx);
        if (step.oversold && replay.oversold === null) replay.oversold = tx;
        const proceeds = tx.quantity.times(tx.price).minus(tx.fee);
        const proceedsBase = toBase(proceeds, tx);
        // Costo que sale con la venta: todo si se cierra la posición; si no, la parte proporcional.
        const costSoldLocal = step.closed
          ? replay.costLocal
          : replay.costLocal.times(tx.quantity).div(available);
        const costSoldBase =
          step.closed || replay.costBase === null
            ? replay.costBase
            : replay.costBase.times(tx.quantity).div(available);
        replay.realizedLocal = replay.realizedLocal.plus(proceeds.minus(costSoldLocal));
        replay.realizedBase = addNullable(
          replay.realizedBase,
          subNullable(proceedsBase, costSoldBase),
        );
        replay.netContributedBase = subNullable(replay.netContributedBase, proceedsBase);
        replay.costLocal = replay.costLocal.minus(costSoldLocal);
        replay.costBase = subNullable(replay.costBase, costSoldBase);
        replay.quantity = step.quantity;
        if (step.closed) {
          // La posición vuelve a empezar de cero (también el costo en la base, aunque faltara un dato).
          replay.costLocal = ZERO;
          replay.costBase = ZERO;
          replay.closedAt = tx.date;
        }
        replay.hasActivity = true;
        if (inSession) sellsInSession = sellsInSession.plus(tx.quantity.times(tx.price));
        break;
      }
      case 'dividend': {
        const net = tx.amount.minus(tx.fee);
        const netBase = toBase(net, tx);
        replay.dividendsLocal = replay.dividendsLocal.plus(net);
        replay.dividendsBase = addNullable(replay.dividendsBase, netBase);
        replay.netContributedBase = subNullable(replay.netContributedBase, netBase);
        replay.hasActivity = true;
        break;
      }
      case 'split':
        replay.quantity = stepQuantity(replay.quantity, tx).quantity;
        if (inSession) splitInSession = splitInSession.times(tx.splitTo).div(tx.splitFrom);
        break;
    }
  }

  if (sessionDate !== null) {
    replay.session = {
      startQuantity: (quantityAtStart ?? replay.quantity).times(splitInSession),
      endQuantity: quantityAtEnd ?? replay.quantity,
      buys: buysInSession,
      sells: sellsInSession,
    };
  }
  return replay;
}
