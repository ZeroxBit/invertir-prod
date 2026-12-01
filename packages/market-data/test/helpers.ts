import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from 'vitest';

import { MarketDataError } from '../src';

/**
 * Lee una fixture de respuestas reales de un proveedor
 * (`test/fixtures/<proveedor>/<nombre>.json`). Por defecto, de Twelve Data.
 */
// Las fixtures son JSON sin tipar y los tests las modifican libremente: `any` es lo práctico aquí.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fixture<T = any>(
  name: string,
  provider: 'twelvedata' | 'alphavantage' = 'twelvedata',
): T {
  const path = join(__dirname, 'fixtures', provider, `${name}.json`);
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Clave de API falsa; los tests comprueban que no se filtra en ningún sitio. */
export const TEST_API_KEY = 'td_test_SECRET_key_9f3a1c';

/** Petición registrada por {@link createFetchStub}. */
export interface RecordedCall {
  url: URL;
  headers: Headers;
  signal: AbortSignal | undefined;
  /** Parámetro de la consulta, o `undefined` si falta. */
  param(name: string): string | undefined;
}

/** Respuesta JSON con cabeceras opcionales. */
export function jsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'content-type': 'application/json', ...init.headers },
  });
}

/** `fetch` simulado que registra las llamadas y responde con `handler`. Sin red. */
export function createFetchStub(handler: (call: RecordedCall) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const stub = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const call: RecordedCall = {
      url,
      headers: new Headers(init?.headers),
      signal: init?.signal ?? undefined,
      param: (name) => url.searchParams.get(name) ?? undefined,
    };
    calls.push(call);
    return handler(call);
  };
  return { fetch: stub as typeof fetch, calls };
}

/** Reloj y espera falsos: dormir adelanta el reloj, así que los tests no esperan de verdad. */
export function createFakeClock(startIso: string) {
  let time = Date.parse(startIso);
  const sleeps: number[] = [];
  return {
    now: () => time,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      time += ms;
    },
    advance: (ms: number) => {
      time += ms;
    },
    set: (iso: string) => {
      time = Date.parse(iso);
    },
    sleeps,
  };
}

/** Ejecuta algo que debe fallar y devuelve el error (que ha de ser un `MarketDataError`). */
export async function failureOf(run: () => Promise<unknown>): Promise<MarketDataError> {
  const error = await run().then(
    () => {
      throw new Error('se esperaba un error');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(MarketDataError);
  return error as MarketDataError;
}
