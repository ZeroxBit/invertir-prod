import type { InstrumentSummary } from './api';
import type { MarketDataKind } from './health';
import type { InstrumentType } from './market';

/**
 * Contratos de las alertas y de los avisos (Fase 5). Sin usuario: el proyecto es local y de un solo
 * usuario.
 *
 * Una alerta se evalúa con cada cotización nueva (en el worker), se dispara al CRUZAR el umbral y una
 * sola vez; después se puede reactivar. Si al crearla o reactivarla la condición ya se cumple, queda
 * "en espera" (`armed: false`) hasta que deje de cumplirse.
 *
 * Lo que escribe el usuario (el umbral) viaja como TEXTO DECIMAL (`"10.5"`); los valores observados
 * son `number`, o `null` cuando no hay dato.
 */

/**
 * Qué mide una alerta: el precio, el cambio % del día, el RSI diario o el precio frente a su media
 * móvil simple. Coincide con el enum `alert_kind` de la BD.
 */
export const ALERT_KINDS = ['price', 'change_percent', 'rsi', 'sma'] as const;

/** Qué mide una alerta. */
export type AlertKind = (typeof ALERT_KINDS)[number];

/** Direcciones de una alerta: se dispara al pasar por encima o por debajo. Coincide con `alert_direction`. */
export const ALERT_DIRECTIONS = ['above', 'below'] as const;

/** Dirección de una alerta. */
export type AlertDirection = (typeof ALERT_DIRECTIONS)[number];

/**
 * Estados de una alerta (coinciden con el enum `alert_status` de la BD): `active` (se evalúa),
 * `paused` (no se evalúa) y `triggered` (ya se disparó; se puede reactivar).
 */
export const ALERT_STATUSES = ['active', 'paused', 'triggered'] as const;

/** Estado de una alerta. */
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/** Periodos (en sesiones) de la media móvil simple con la que se compara el precio. */
export const ALERT_SMA_PERIODS = [20, 50, 100, 200] as const;

/** Periodo de la media móvil de una alerta. */
export type AlertSmaPeriod = (typeof ALERT_SMA_PERIODS)[number];

/** Periodo del RSI de las alertas (siempre diario). */
export const ALERT_RSI_PERIOD = 14;

/** Número máximo de alertas. Acota el seguimiento de instrumentos. */
export const MAX_ALERTS = 50;

/** Longitud máxima de la nota de una alerta. */
export const MAX_ALERT_NOTE = 200;

/** Tipos de instrumento sobre los que se puede crear una alerta: acciones, ETF, divisas y cripto. */
export const ALERTABLE_TYPES = [
  'stock',
  'etf',
  'forex',
  'crypto',
] as const satisfies readonly InstrumentType[];

/** Tipo de instrumento sobre el que se puede crear una alerta. */
export type AlertableType = (typeof ALERTABLE_TYPES)[number];

/**
 * Indica si se puede crear una alerta sobre un instrumento de ese tipo (acciones, ETF, divisas y
 * cripto; los índices, las materias primas y los bonos no).
 */
export function isAlertable(type: InstrumentType): type is AlertableType {
  return (ALERTABLE_TYPES as readonly InstrumentType[]).includes(type);
}

/** Alerta de precio: el precio pasa por encima o por debajo del umbral. */
export interface PriceAlertCondition {
  /** Qué mide. */
  kind: 'price';
  /** Por encima o por debajo. */
  direction: AlertDirection;
  /** Precio en la divisa del instrumento, texto decimal mayor que cero. */
  threshold: string;
}

/** Alerta de cambio % del día: el cambio respecto al cierre anterior pasa el umbral. */
export interface ChangePercentAlertCondition {
  /** Qué mide. */
  kind: 'change_percent';
  /** `above` (sube más de) o `below` (baja más de). */
  direction: AlertDirection;
  /**
   * Porcentaje CON SIGNO, texto decimal: mayor que cero con `above` (`"3"` es +3 %) y menor que cero
   * con `below` (`"-3"` es -3 %).
   */
  threshold: string;
}

/** Alerta de RSI: el RSI diario de {@link ALERT_RSI_PERIOD} periodos pasa por encima o por debajo del nivel. */
export interface RsiAlertCondition {
  /** Qué mide. */
  kind: 'rsi';
  /** Por encima o por debajo. */
  direction: AlertDirection;
  /** Nivel del RSI, texto decimal entre 0 y 100 (exclusivos). */
  threshold: string;
}

/** Alerta de media móvil: el precio pasa por encima o por debajo de su media simple diaria. */
export interface SmaAlertCondition {
  /** Qué mide. */
  kind: 'sma';
  /** El precio por encima o por debajo de la media. */
  direction: AlertDirection;
  /** Sesiones de la media. */
  period: AlertSmaPeriod;
}

/** Condición de una alerta: unión discriminada por `kind`. */
export type AlertCondition =
  PriceAlertCondition | ChangePercentAlertCondition | RsiAlertCondition | SmaAlertCondition;

/** Cuerpo de `POST /alerts` (crear una alerta). */
export interface CreateAlertPayload {
  /** Símbolo del instrumento (ver {@link ALERTABLE_TYPES}). */
  symbol: string;
  /** Condición de la alerta. */
  condition: AlertCondition;
  /** Nota libre, de hasta {@link MAX_ALERT_NOTE} caracteres. */
  note?: string;
}

/**
 * Cuerpo de `PATCH /alerts/:id`. Debe llevar al menos un campo. Cambiar la condición o pasar a
 * `active` la reevalúa desde cero (puede quedar en espera, ver `armed`).
 */
export interface UpdateAlertPayload {
  /** `active` reactiva (o activa) la alerta; `paused` la pausa. `triggered` solo lo pone el worker. */
  status?: 'active' | 'paused';
  /** Nueva condición. */
  condition?: AlertCondition;
  /** Nueva nota; `null` la borra. */
  note?: string | null;
}

/** Una alerta, tal como la devuelve la API. */
export interface AlertItem {
  /** Identificador de la alerta. */
  id: number;
  /** Instrumento de la alerta. */
  instrument: InstrumentSummary;
  /** Condición. */
  condition: AlertCondition;
  /** Estado. */
  status: AlertStatus;
  /**
   * `false` si la condición ya se cumplía al activarla: espera a que deje de cumplirse para poder
   * dispararse (las de cambio % se rearman solas en la sesión siguiente).
   */
  armed: boolean;
  /** Nota, o `null` si no hay. */
  note: string | null;
  /** Último valor observado de la condición (precio, % del día, RSI o media), o `null` si no se ha evaluado. */
  lastValue: number | null;
  /**
   * Hora (`updatedAt`, ISO 8601) de la última COTIZACIÓN observada de la alerta, o `null` si aún no
   * se ha observado ninguna. NO es la hora del reloj en que se evaluó: el worker descarta toda
   * cotización cuyo `updatedAt` sea menor o igual a este valor, y la API (al crear, reactivar o
   * cambiar la condición) y el worker lo fijan siempre junto con `lastValue`.
   */
  lastEvaluatedAt: string | null;
  /** Momento del disparo, en formato ISO 8601, o `null` si no se ha disparado. */
  triggeredAt: string | null;
  /** Valor observado en el disparo, o `null` si no se ha disparado. */
  triggeredValue: number | null;
  /** Momento de creación, en formato ISO 8601. */
  createdAt: string;
}

/** Respuesta de `GET /alerts`. */
export interface AlertsResponse {
  /** Alertas, de la más reciente a la más antigua. */
  items: AlertItem[];
  /** Máximo de alertas ({@link MAX_ALERTS}). */
  max: number;
  /** Cada cuántos segundos se actualizan las cotizaciones (y se evalúan las alertas), o `null` si todavía no se sabe. */
  quoteIntervalSeconds: number | null;
  /** Tipo de datos de mercado (`mock` si los precios son simulados), o `null` si no se sabe. */
  marketDataKind: MarketDataKind | null;
}

/**
 * Lo que enseña el formulario antes de guardar una alerta (`POST /alerts/preview`): el valor actual
 * de lo que se vigila y si la condición ya se cumple (en cuyo caso la alerta quedará en espera).
 */
export interface AlertPreview {
  /** Valor actual de lo que mide la condición (precio, % del día, RSI o media), o `null` si no se puede calcular. */
  value: number | null;
  /** Valor con el que se compara: el umbral o, en las de media móvil, el valor de la media. `null` si no hay. */
  reference: number | null;
  /** `true` si la condición ya se cumple ahora, `false` si no, `null` si no se puede saber. */
  met: boolean | null;
  /** Momento de la cotización usada, en formato ISO 8601, o `null` si no hay. */
  at: string | null;
}

/** Instantánea de una alerta disparada: es el `data` de la notificación. */
export interface AlertNotificationData {
  /** Condición que se cumplió. */
  condition: AlertCondition;
  /** Símbolo del instrumento. */
  symbol: string;
  /** Nombre del instrumento. */
  name: string;
  /** Divisa de cotización del instrumento. */
  currency: string;
  /** Valor observado de la condición en el disparo (precio, % del día, RSI o media). */
  value: number;
  /** Valor con el que se comparó (el umbral o el valor de la media), o `null` si no aplica. */
  reference: number | null;
  /** Precio en el disparo. */
  price: number;
  /** Momento de la cotización que disparó la alerta, en formato ISO 8601. */
  quotedAt: string;
}

/** Un aviso de alerta disparada (la campana de la cabecera). */
export interface NotificationItem {
  /** Identificador del aviso. */
  id: number;
  /** Alerta que lo generó, o `null` si se borró. */
  alertId: number | null;
  /** Instantánea del disparo. */
  data: AlertNotificationData;
  /** `true` si el precio era simulado (datos del mock): las cifras no son reales. */
  simulated: boolean;
  /** Momento del disparo, en formato ISO 8601. */
  createdAt: string;
  /** Momento en que se leyó, en formato ISO 8601, o `null` si no se ha leído. */
  readAt: string | null;
}

/** Número de avisos por página si no se indica `limit`. */
export const NOTIFICATIONS_DEFAULT_LIMIT = 20;

/** Número máximo de avisos por página (`limit`). */
export const NOTIFICATIONS_MAX_LIMIT = 100;

/** Parámetros de consulta de `GET /notifications`. */
export interface NotificationsQuery {
  /** Solo los no leídos. */
  unread?: boolean;
  /** Cursor opaco de la página siguiente (el `nextCursor` de la respuesta anterior). */
  cursor?: string;
  /** Avisos por página: por defecto {@link NOTIFICATIONS_DEFAULT_LIMIT}, como máximo {@link NOTIFICATIONS_MAX_LIMIT}. */
  limit?: number;
}

/** Respuesta de `GET /notifications`. */
export interface NotificationsResponse {
  /** Avisos de la página, del más reciente al más antiguo. */
  items: NotificationItem[];
  /** Total de avisos sin leer (de todas las páginas). */
  unreadCount: number;
  /** Cursor opaco para pedir la página siguiente, o `null` si no hay más. */
  nextCursor: string | null;
}

/** Cuerpo de `POST /notifications/read` (marcar como leídos). */
export interface MarkReadPayload {
  /** Identificadores de los avisos a marcar; sin `ids` se marcan todos. */
  ids?: number[];
}

/** Una cifra decimal en texto sin ceros de más: `"200.00000000"` es `"200"` y `"10.50"` es `"10.5"`. */
function trimDecimal(text: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!match) return text.trim();
  const integer = match[2] ?? '0';
  const fraction = (match[3] ?? '').replace(/0+$/, '');
  const grouped = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${match[1] ?? ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}

/** Cifra de un umbral sin signo, para escribirla en una frase ("3", "2.5", "1,200"). */
function unsignedThreshold(text: string): string {
  const trimmed = trimDecimal(text);
  return trimmed.startsWith('-') ? trimmed.slice(1) : trimmed;
}

/**
 * Frase en español que describe una condición. Es la MISMA en la web y en los logs del worker.
 *
 * Los números llevan punto decimal y coma de millares (es-MX), sin ceros de más.
 *
 * @param condition Condición de la alerta.
 * @param currency Divisa de cotización del instrumento (se escribe tras el precio; por ejemplo, `USD`).
 *
 * @example
 * describeAlertCondition({ kind: 'price', direction: 'above', threshold: '200' }, 'USD');
 * // 'Precio por encima de 200 USD'
 * describeAlertCondition({ kind: 'change_percent', direction: 'below', threshold: '-3' }, 'USD');
 * // 'Baja más de un 3 % en el día'
 * describeAlertCondition({ kind: 'rsi', direction: 'below', threshold: '30' }, 'USD');
 * // 'RSI (14) diario por debajo de 30'
 * describeAlertCondition({ kind: 'sma', direction: 'above', period: 200 }, 'USD');
 * // 'Precio por encima de su media de 200 sesiones'
 */
export function describeAlertCondition(condition: AlertCondition, currency: string): string {
  const side = condition.direction === 'above' ? 'por encima de' : 'por debajo de';
  switch (condition.kind) {
    case 'price': {
      const unit = currency.trim();
      return `Precio ${side} ${trimDecimal(condition.threshold)}${unit ? ` ${unit}` : ''}`;
    }
    case 'change_percent': {
      const verb = condition.direction === 'above' ? 'Sube' : 'Baja';
      return `${verb} más de un ${unsignedThreshold(condition.threshold)} % en el día`;
    }
    case 'rsi':
      return `RSI (${ALERT_RSI_PERIOD}) diario ${side} ${trimDecimal(condition.threshold)}`;
    case 'sma':
      return `Precio ${side} su media de ${condition.period} sesiones`;
  }
}
