import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

import { expect } from 'vitest';

import {
  FundamentalsError,
  normalizeFacts,
  type NormalizedFinancials,
  type SecCompanyFacts,
  type SecFact,
} from '../src';

/**
 * `User-Agent` falso con la forma que exige la SEC (nombre y correo). Los tests comprueban que no se
 * filtra en ningún error ni registro.
 */
export const TEST_USER_AGENT = 'Persona Prueba persona.prueba@ejemplo.invalid';

/** Clave de API falsa de Finnhub; los tests comprueban que no se filtra en ningún sitio. */
export const TEST_API_KEY = 'fh_test_SECRET_key_7d2e9b';

const FIXTURES = join(__dirname, 'fixtures');

/**
 * Lee una fixture JSON de `test/fixtures/<carpeta>/<nombre>.json`. Las fixtures de `companyfacts` se
 * guardan comprimidas (`<nombre>.json.gz`): ver `scripts/trim-fixtures.mjs`.
 */
// Las fixtures son JSON sin tipar y los tests las modifican libremente: `any` es lo práctico aquí.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fixture<T = any>(folder: 'sec' | 'finnhub', name: string): T {
  const plain = join(FIXTURES, folder, `${name}.json`);
  try {
    return JSON.parse(readFileSync(plain, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return JSON.parse(gunzipSync(readFileSync(`${plain}.gz`)).toString('utf8')) as T;
  }
}

/** Hechos contables (`companyfacts`) recortados de una empresa de prueba: `facts_<nombre>`. */
export function secFacts(name: string): SecCompanyFacts {
  return fixture<SecCompanyFacts>('sec', `facts_${name}`);
}

/** Normaliza los hechos recortados de una empresa de prueba (XOM fusiona su CIK predecesor). */
export function normalizeFixture(symbol: string): NormalizedFinancials {
  if (symbol === 'XOM') return normalizeFacts([secFacts('XOM'), secFacts('XOM_anterior')]);
  return normalizeFacts(secFacts(symbol));
}

// ---------------------------------------------------------------------------------------------
// HTTP simulado
// ---------------------------------------------------------------------------------------------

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
    sleeps,
  };
}

/** Ejecuta algo que debe fallar y devuelve el error (que ha de ser un `FundamentalsError`). */
export async function failureOf(run: () => Promise<unknown>): Promise<FundamentalsError> {
  const error = await run().then(
    () => {
      throw new Error('se esperaba un error');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(FundamentalsError);
  return error as FundamentalsError;
}

// ---------------------------------------------------------------------------------------------
// Hechos sintéticos para los casos límite
// ---------------------------------------------------------------------------------------------

/** Un dato de la SEC con los campos mínimos; el resto, por defecto. */
export function fact(
  start: string | undefined,
  end: string,
  val: number,
  filing: { form: string; filed: string; accn: string; fy: number; fp: string },
): SecFact {
  return { ...(start ? { start } : {}), end, val, ...filing };
}

/** Hechos `companyfacts` sintéticos: `{ Concepto: { USD: [datos] } }` de la taxonomía `us-gaap`. */
export function syntheticFacts(
  concepts: Record<string, Record<string, SecFact[]>>,
  dei: Record<string, Record<string, SecFact[]>> = {},
): SecCompanyFacts {
  const wrap = (source: Record<string, Record<string, SecFact[]>>) =>
    Object.fromEntries(Object.entries(source).map(([name, units]) => [name, { units }]));
  return {
    cik: 1,
    entityName: 'Empresa de prueba',
    facts: { 'us-gaap': wrap(concepts), dei: wrap(dei) },
  };
}
