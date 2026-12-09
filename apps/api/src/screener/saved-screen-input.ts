import {
  SAVED_SCREEN_NAME_MAX,
  SCREENER_PARAMS_MAX_LENGTH,
  parseScreenerParams,
  serializeScreenerParams,
} from '@invertir/shared';

import { fail, isPlainObject, ok, type ParseResult } from '../common/parse-result';

/** Datos para crear un filtro guardado, ya validados: el nombre recortado y los parámetros canónicos. */
export interface SavedScreenData {
  name: string;
  params: string;
}

/** Cambios de un filtro guardado, ya validados: solo lo que se indicó. */
export type SavedScreenChanges = Partial<SavedScreenData>;

/** Caracteres de control (saltos de línea, tabuladores...): no tienen sentido en un nombre. */
const CONTROL_CHARACTERS = /\p{Cc}/u;

/** Número de caracteres como los cuenta PostgreSQL (puntos de código, no unidades UTF-16). */
function characterCount(text: string): number {
  return [...text].length;
}

/**
 * Valida el nombre: un texto de 1 a {@link SAVED_SCREEN_NAME_MAX} caracteres una vez recortado, sin
 * caracteres de control. Devuelve el nombre recortado o `undefined` (y añade el error).
 */
export function readScreenName(value: unknown, errors: string[]): string | undefined {
  if (typeof value !== 'string') {
    errors.push('name debe ser un texto');
    return undefined;
  }
  const name = value.trim();
  if (name === '') {
    errors.push('name no puede estar vacío');
  } else if (characterCount(name) > SAVED_SCREEN_NAME_MAX) {
    errors.push(`name admite como máximo ${SAVED_SCREEN_NAME_MAX} caracteres`);
  } else if (CONTROL_CHARACTERS.test(name)) {
    errors.push('name no puede llevar saltos de línea ni otros caracteres de control');
  } else {
    return name;
  }
  return undefined;
}

/**
 * Valida los parámetros de un filtro y los devuelve en su forma CANÓNICA (`serializeScreenerParams`:
 * orden fijo, listas ordenadas, sin lo que está por defecto). Es una cadena de consulta como la de la
 * URL de la web, con o sin «?» al principio; puede ser vacía (el filtro por defecto). Devuelve
 * `undefined` (y añade los errores) si no es un texto, es demasiado larga o `parseScreenerParams`
 * encuentra algún error.
 */
export function readScreenParams(value: unknown, errors: string[]): string | undefined {
  if (typeof value !== 'string') {
    errors.push('params debe ser un texto (la cadena de consulta del filtro, puede ser vacía)');
    return undefined;
  }
  if (value.length > SCREENER_PARAMS_MAX_LENGTH) {
    errors.push(`params admite como máximo ${SCREENER_PARAMS_MAX_LENGTH} caracteres`);
    return undefined;
  }
  const parsed = parseScreenerParams(new URLSearchParams(value));
  if (parsed.errors.length > 0) {
    errors.push(...parsed.errors.map((error) => `params no es válido: ${error}`));
    return undefined;
  }
  const canonical = serializeScreenerParams(parsed.query);
  if (canonical.length > SCREENER_PARAMS_MAX_LENGTH) {
    errors.push(
      `params admite como máximo ${SCREENER_PARAMS_MAX_LENGTH} caracteres una vez ordenados y codificados`,
    );
    return undefined;
  }
  return canonical;
}

/** Propiedades que admite el cuerpo; cualquier otra es un error. */
const BODY_FIELDS = ['name', 'params'] as const;

function readBody(body: unknown, errors: string[]): Record<string, unknown> | undefined {
  if (!isPlainObject(body)) {
    errors.push('El cuerpo debe ser un objeto JSON con name y params');
    return undefined;
  }
  for (const key of Object.keys(body)) {
    if (!(BODY_FIELDS as readonly string[]).includes(key)) {
      errors.push(`La propiedad "${key}" no es válida: usa name y params`);
    }
  }
  return body;
}

/** Valida el cuerpo de `POST /screener/saved`: `name` y `params` son obligatorios. */
export function parseCreateSavedScreen(body: unknown): ParseResult<SavedScreenData> {
  const errors: string[] = [];
  const object = readBody(body, errors);
  if (object === undefined) return fail(errors);

  let name: string | undefined;
  if (object['name'] === undefined) errors.push('name es obligatorio');
  else name = readScreenName(object['name'], errors);

  let params: string | undefined;
  if (object['params'] === undefined)
    errors.push('params es obligatorio (puede ser un texto vacío)');
  else params = readScreenParams(object['params'], errors);

  if (errors.length > 0 || name === undefined || params === undefined) return fail(errors);
  return ok({ name, params });
}

/** Valida el cuerpo de `PATCH /screener/saved/:id`: `name` y `params` son opcionales, pero al menos uno. */
export function parseUpdateSavedScreen(body: unknown): ParseResult<SavedScreenChanges> {
  const errors: string[] = [];
  const object = readBody(body, errors);
  if (object === undefined) return fail(errors);

  const changes: SavedScreenChanges = {};
  if (object['name'] !== undefined) {
    const name = readScreenName(object['name'], errors);
    if (name !== undefined) changes.name = name;
  }
  if (object['params'] !== undefined) {
    const params = readScreenParams(object['params'], errors);
    if (params !== undefined) changes.params = params;
  }
  if (errors.length === 0 && object['name'] === undefined && object['params'] === undefined) {
    errors.push('Indica name o params (o los dos) para cambiar el filtro');
  }
  return errors.length > 0 ? fail(errors) : ok(changes);
}
