import {
  describeAlertCondition,
  type AlertItem,
  type AlertKind,
  type InstrumentSummary,
  type NotificationItem,
} from '@invertir/shared';
import { formatNumber, formatPercent, formatPrice } from '@/lib/format';

/** Estado de una alerta tal como se enseña: "en espera" es una alerta activa que aún no está armada. */
export type AlertState = 'active' | 'waiting' | 'paused' | 'triggered';

/** Estado visible de una alerta. */
export function alertState(alert: Pick<AlertItem, 'status' | 'armed'>): AlertState {
  if (alert.status === 'triggered') return 'triggered';
  if (alert.status === 'paused') return 'paused';
  return alert.armed ? 'active' : 'waiting';
}

/** Texto de cada estado. */
export const ALERT_STATE_LABELS: Record<AlertState, string> = {
  active: 'Activa',
  waiting: 'En espera',
  paused: 'Pausada',
  triggered: 'Disparada',
};

/**
 * Qué significa "en espera" para un tipo de alerta (el cambio % se rearma solo con la sesión
 * siguiente). En el formulario (`when = 'preview'`) la alerta aún no existe: "ya se cumple ahora".
 */
export function waitingExplanation(kind: AlertKind, when: 'active' | 'preview' = 'active'): string {
  const base =
    when === 'preview'
      ? 'La condición ya se cumple ahora: avisará cuando deje de cumplirse y vuelva a cruzar'
      : 'La condición ya se cumplía al activar la alerta: avisará cuando deje de cumplirse y vuelva a cruzar';
  return kind === 'change_percent'
    ? `${base}, o desde la siguiente sesión, cuando se rearma sola.`
    : `${base}.`;
}

/** Explicación corta de cada estado, para el texto bajo la insignia. */
export function stateExplanation(alert: AlertItem): string | null {
  switch (alertState(alert)) {
    case 'waiting':
      return waitingExplanation(alert.condition.kind);
    case 'paused':
      return 'No se comprueba hasta que la reactives.';
    case 'triggered':
      return 'Ya avisó una vez. Reactívala para que vuelva a vigilar.';
    default:
      return null;
  }
}

/** Valor observado con el formato de su tipo: precio, % del día o RSI (en la media móvil se observa el precio). */
export function formatObserved(
  kind: AlertKind,
  value: number | null | undefined,
  instrument: Pick<InstrumentSummary, 'symbol' | 'currency'> & Partial<InstrumentSummary>,
): string {
  switch (kind) {
    case 'change_percent':
      return formatPercent(value);
    case 'rsi':
      return formatNumber(value, { decimals: 1 });
    default:
      return formatPrice(value, instrument.currency, {
        symbol: instrument.symbol,
        type: instrument.type,
      });
  }
}

/**
 * Cada cuánto se comprueban las alertas, para la frase de la página ("Se comprueban …"). Se evalúan
 * con cada cotización nueva, y las cotizaciones se actualizan cada `seconds`.
 */
export function describeCheckInterval(seconds: number | null): string {
  const base = 'con cada cotización nueva';
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return base;
  if (seconds < 90) return `${base}, aproximadamente cada ${Math.round(seconds)} segundos`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${base}, aproximadamente cada ${minutes} minutos`;
  const hours = Math.round(minutes / 60);
  return hours === 1
    ? `${base}, aproximadamente cada hora`
    : `${base}, aproximadamente cada ${hours} horas`;
}

/** Título de un aviso: `AAPL: Precio por encima de 200 USD`. */
export function notificationTitle(item: NotificationItem): string {
  const { data } = item;
  return `${data.symbol}: ${describeAlertCondition(data.condition, data.currency)}`;
}

/** Aviso de que el precio no es real, o `null` si lo es. */
export const SIMULATED_NOTICE = 'precio simulado';

/**
 * Detalle de un aviso: a qué precio se cumplió (y, si lo que se vigila no es el precio, el valor
 * observado). Un aviso con precio simulado lo dice siempre.
 */
export function notificationDetail(item: NotificationItem): string {
  const { data } = item;
  const price = formatPrice(data.price, data.currency, { symbol: data.symbol });
  const parts: string[] = [];
  if (data.condition.kind === 'change_percent' || data.condition.kind === 'rsi') {
    parts.push(
      `${data.condition.kind === 'rsi' ? 'RSI' : 'Cambio del día'} ${formatObserved(
        data.condition.kind,
        data.value,
        { symbol: data.symbol, currency: data.currency },
      )}`,
    );
  }
  parts.push(`precio ${price}`);
  if (data.condition.kind === 'sma' && data.reference !== null) {
    parts.push(`media ${formatPrice(data.reference, data.currency, { symbol: data.symbol })}`);
  }
  const text = parts.join(' · ');
  return item.simulated ? `${text} (${SIMULATED_NOTICE})` : text;
}

/** Frase única de un aviso para el mensaje en vivo y la notificación del navegador. */
export function notificationMessage(item: NotificationItem): string {
  return `${notificationTitle(item)} · ${notificationDetail(item)}`;
}
