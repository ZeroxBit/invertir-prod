'use client';

import { normalizeSymbol, type Quote } from '@invertir/shared';
import { useMemo, useSyncExternalStore } from 'react';
import { NO_QUOTES, getRealtimeClient, normalizeSymbols, type RealtimeStatus } from './client';
import { isOlderQuote } from './quotes';

const getServerQuotes = () => NO_QUOTES;
const getServerStatus = (): RealtimeStatus => 'connecting';

/**
 * Cotizaciones en vivo de unos símbolos: `{ [símbolo]: Quote }` con las que ya llegaron (un símbolo
 * sin cotización simplemente no está en el objeto). Las claves son los símbolos normalizados
 * (mayúsculas).
 *
 * Varios componentes pueden pedir el mismo símbolo: se suscribe una sola vez y se cancela cuando
 * el último lo suelta. El objeto devuelto solo cambia cuando cambia alguna de sus cotizaciones.
 * En el servidor devuelve siempre `{}`.
 */
export function useLiveQuotes(symbols: readonly string[]): Readonly<Record<string, Quote>> {
  // `,` no puede formar parte de un símbolo, así que la clave identifica la lista sin ambigüedad.
  const key = normalizeSymbols(symbols).join(',');
  const client = getRealtimeClient();
  const view = useMemo(() => client.createView(key === '' ? [] : key.split(',')), [client, key]);
  return useSyncExternalStore(view.subscribe, view.getSnapshot, getServerQuotes);
}

/**
 * Cotización en vivo de un símbolo. `initial` es la cotización con la que se pintó la página en el
 * servidor: se muestra hasta que llega una más reciente (nunca se sustituye una cotización por otra
 * más antigua). Con `symbol` vacío no se suscribe a nada y devuelve `initial` (o `null`).
 */
export function useLiveQuote(
  symbol: string | null | undefined,
  initial?: Quote | null,
): Quote | null {
  const normalized = symbol ? normalizeSymbol(symbol) : '';
  const quotes = useLiveQuotes(normalized === '' ? [] : [normalized]);
  const live = normalized === '' ? undefined : quotes[normalized];
  if (live && (!initial || !isOlderQuote(live, initial))) return live;
  return initial ?? null;
}

/** Estado de la conexión en tiempo real. En el servidor (y al hidratar) es `'connecting'`. */
export function useRealtimeStatus(): RealtimeStatus {
  const client = getRealtimeClient();
  return useSyncExternalStore(client.subscribeStatus, client.getStatus, getServerStatus);
}
