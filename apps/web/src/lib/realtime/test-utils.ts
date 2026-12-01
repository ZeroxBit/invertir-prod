import type { Quote } from '@invertir/shared';
import type { RealtimeSocket } from './client';

type Listener = (...args: unknown[]) => void;

/** Mensaje enviado por el cliente al servidor. */
export interface SentMessage {
  event: string;
  payload: unknown;
  ack?: (response: unknown) => void;
}

/** Socket simulado: guarda lo que se emite y permite lanzar eventos del servidor. */
export class FakeSocket implements RealtimeSocket {
  readonly sent: SentMessage[] = [];
  disconnected = false;
  private readonly listeners = new Map<string, Listener[]>();

  on(event: string, listener: Listener): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    return this;
  }

  emit(event: string, payload?: unknown, ack?: (response: unknown) => void): this {
    this.sent.push({ event, payload, ack });
    return this;
  }

  disconnect(): this {
    this.disconnected = true;
    return this;
  }

  /** Simula un evento del servidor (`connect`, `quote`…). */
  receive(event: string, ...args: unknown[]): void {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }

  /** Mensajes enviados de un evento, en orden. */
  sentOf(event: string): unknown[] {
    return this.sent.filter((message) => message.event === event).map((m) => m.payload);
  }
}

/** Cotización de prueba; `updatedAt` por defecto es las 15:00 UTC y `minutes` la adelanta. */
export function makeQuote(
  symbol: string,
  overrides: Partial<Quote> & { minutes?: number } = {},
): Quote {
  const { minutes = 0, ...rest } = overrides;
  return {
    symbol,
    price: 100,
    change: 1,
    changePercent: 1,
    volume: 1000,
    previousClose: 99,
    dayHigh: 101,
    dayLow: 98,
    updatedAt: new Date(Date.UTC(2026, 11, 1, 15, minutes)).toISOString(),
    ...rest,
  };
}

/** Deja que corran las tareas pendientes en microtareas (el cliente agrupa los envíos así). */
export async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}
