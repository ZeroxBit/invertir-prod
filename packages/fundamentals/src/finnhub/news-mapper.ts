import { isRecord, toNumber } from '../internal/http';

/** Categorías de `GET /news` de Finnhub. */
export const FINNHUB_NEWS_CATEGORIES = ['general', 'crypto', 'forex', 'merger'] as const;

/** Categoría de las noticias generales del mercado. */
export type FinnhubNewsCategory = (typeof FINNHUB_NEWS_CATEGORIES)[number];

/**
 * Noticia de Finnhub ya limpia: sin HTML ni entidades, sin el sufijo del medio en el titular y con
 * un resumen corto. No lleva imagen (no se usa).
 */
export interface FinnhubNewsArticle {
  /** ID de la noticia en Finnhub: entero positivo de 32 bits. Es el mismo en todas las peticiones. */
  providerId: number;
  /** Titular, sin HTML, sin entidades y sin el sufijo " - Medio" (si coincide con `source`). */
  headline: string;
  /** Resumen de 280 caracteres como máximo (con la elipsis); `null` si no hay o solo repite el titular. */
  summary: string | null;
  /** Medio. Si Finnhub no lo da, el host de la URL sin `www.`. */
  source: string;
  /** Enlace http(s) al original, normalizado (`URL.href`); nunca con usuario ni contraseña. */
  url: string;
  /** Fecha de publicación. */
  publishedAt: Date;
}

/** Máximo de caracteres (UTF-16, la elipsis incluida) del resumen. */
export const NEWS_SUMMARY_MAX_LENGTH = 280;

/** Una noticia fechada antes de esta fecha (inicio de 2000) se descarta: es un dato corrupto. */
const MIN_PUBLISHED_MS = Date.UTC(2000, 0, 1);
/** Una noticia con más de un día de adelanto sobre el reloj del cliente se descarta. */
const MAX_FUTURE_MS = 86_400_000;
const MAX_INT32 = 2_147_483_647;
const ELLIPSIS = '…';

// ---------------------------------------------------------------------------------------------
// Limpieza de texto
// ---------------------------------------------------------------------------------------------

/**
 * Limpia un texto de una noticia y lo deja como texto plano de una línea.
 *
 * 0. Repara el UTF-8 leído como Latin-1 (`â\u0080\u0099` por `’`) con {@link repairMojibake}.
 * 1. Quita los caracteres de control (salvo los espacios en blanco), los de dirección bidi, los
 *    invisibles de ancho cero y los sustitutos desparejados (que Postgres rechaza).
 * 2. Quita el HTML: `<script>`, `<style>` y los comentarios, con su contenido; las demás etiquetas,
 *    solo ellas. Las de bloque (`<p>`, `<br>`, `<div>`...) dejan un espacio para que no se peguen las
 *    palabras; las de línea (`<b>`, `<a>`...) no. Una etiqueta sin cerrar (`<a href="x`) se descarta
 *    junto con lo que queda del texto, como hacen los navegadores.
 * 3. Decodifica UNA vez las entidades con nombre habituales (`&amp;`, `&rsquo;`, `&eacute;`...) y las
 *    numéricas (`&#39;`, `&#x27;`). Un punto de código inválido (`&#0;`, `&#55296;`, `&#99999999;`)
 *    se descarta; una entidad desconocida o sin `;` se deja tal cual (`S&P 500`).
 * 4. Repite 1 y 2 sobre el resultado, para que el HTML escapado (`&lt;b&gt;hola&lt;/b&gt;`) tampoco
 *    deje etiquetas a la vista. No vuelve a decodificar: `&amp;lt;` queda como `&lt;`.
 * 5. Colapsa los espacios.
 *
 * Un `<` que no abre una etiqueta (`A < B`, `1<2`, `&lt;3`) se conserva. Todo el recorrido es lineal:
 * ninguna expresión regular puede retroceder sin límite.
 */
export function cleanNewsText(input: string): string {
  let text = removeInvisible(repairMojibake(input));
  text = stripMarkup(text);
  text = decodeEntities(text);
  text = removeInvisible(text);
  if (text.includes('<')) text = stripMarkup(text);
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Repara el texto UTF-8 que se leyó como Latin-1 (mojibake): el apóstrofo `’` (bytes E2 80 99)
 * llega como los tres caracteres `â\u0080\u0099`, el espacio duro como `Â\u00a0`, etc. Finnhub lo
 * entrega así en algunas fuentes (SeekingAlpha).
 *
 * Sustituye cada secuencia de un carácter U+00C2-U+00F4 seguido de uno a tres de U+0080-U+00BF que
 * sea UTF-8 VÁLIDO (sin formas sobrelargas, sustitutos ni puntos de código por encima de U+10FFFF)
 * por el carácter que representa, pero SOLO si la secuencia contiene algún carácter U+0080-U+009F
 * (un control que ningún texto correcto lleva) o empieza por `Â` o `Ã` (los dos primeros bytes de
 * los caracteres hasta U+00FF y el espacio duro). Así no se estropea el texto legítimo: `«CAFÉ»`
 * (`É` + `»` serían un UTF-8 válido), `café`, `São Paulo` o `SÃO PAULO` quedan como están.
 *
 * Una sola pasada, sin bucle: un texto codificado dos veces solo pierde un nivel. Una secuencia
 * truncada (al final del texto, o con un carácter ajeno en medio) se deja tal cual. El resultado
 * pasa después por el resto de la limpieza, que quita los controles y los caracteres bidi que haya
 * producido la reparación y colapsa el espacio duro. Coste lineal: cada posición mira como mucho
 * los tres caracteres siguientes.
 */
export function repairMojibake(text: string): string {
  const parts: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const lead = text.charCodeAt(i);
    if (lead < 0xc2 || lead > 0xf4) {
      i++;
      continue;
    }
    const length = lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
    const repaired = decodeLatin1Utf8(text, i, lead, length);
    if (repaired === undefined) {
      i++;
      continue;
    }
    parts.push(text.slice(start, i), repaired);
    i += length;
    start = i;
  }
  if (start === 0) return text; // ninguna sustitución (una siempre deja `start` en 2 o más)
  parts.push(text.slice(start));
  return parts.join('');
}

/** El carácter que representan los `length` caracteres desde `at`, o `undefined` si no se repara. */
function decodeLatin1Utf8(
  text: string,
  at: number,
  lead: number,
  length: number,
): string | undefined {
  if (at + length > text.length) return undefined; // truncada
  let codePoint = lead & (0xff >> (length + 1)); // los bits útiles del primer byte
  let hasC1 = false;
  for (let k = 1; k < length; k++) {
    const byte = text.charCodeAt(at + k);
    if (byte < 0x80 || byte > 0xbf) return undefined; // no es un byte de continuación
    if (byte <= 0x9f) hasC1 = true;
    codePoint = (codePoint << 6) | (byte & 0x3f);
  }
  if (!hasC1 && lead !== 0xc2 && lead !== 0xc3) return undefined; // texto legítimo (`É»`)
  // UTF-8 válido: sin formas sobrelargas, sin sustitutos y sin pasar de U+10FFFF.
  const minimum = length === 2 ? 0x80 : length === 3 ? 0x800 : 0x10000;
  if (codePoint < minimum || codePoint > 0x10ffff) return undefined;
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return undefined;
  return String.fromCodePoint(codePoint);
}

/**
 * Recorta un texto a `maxLength` caracteres como máximo, contando la elipsis `…`, en límite de
 * palabra y sin partir un par sustituto. Sin cambios si ya cabe. Si la primera palabra no cabe, corta
 * por la mitad de ella.
 */
export function truncateNewsText(
  text: string,
  maxLength: number = NEWS_SUMMARY_MAX_LENGTH,
): string {
  if (text.length <= maxLength) return text;
  // Con la elipsis, caben `maxLength - 1` caracteres del texto.
  let hardEnd = Math.max(0, maxLength - 1);
  // No partir un par sustituto: si el último carácter que cabe es la mitad alta, queda fuera.
  if (hardEnd > 0 && isHighSurrogate(text.charCodeAt(hardEnd - 1))) hardEnd--;
  let end = hardEnd;
  // En límite de palabra: si el siguiente carácter no es un espacio, retrocede hasta uno.
  if (!isSpace(text.charAt(end))) {
    let boundary = end;
    while (boundary > 0 && !isSpace(text.charAt(boundary - 1))) boundary--;
    if (boundary > 0) end = boundary;
  }
  end = trimTrailingEnd(text, end);
  if (end === 0) end = trimTrailingEnd(text, hardEnd);
  return `${text.slice(0, end)}${ELLIPSIS}`;
}

/** Posición donde acaba el texto sin espacios ni signos de separación al final. */
function trimTrailingEnd(text: string, end: number): number {
  let result = end;
  while (result > 0 && /[\s,;:(\-–—/]/.test(text.charAt(result - 1))) result--;
  return result;
}

function isSpace(char: string): boolean {
  return char !== '' && /\s/.test(char);
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** Caracteres que se eliminan: control (salvo espacios), bidi y de ancho cero. */
function isInvisibleCode(code: number): boolean {
  if (code < 0x20) return code < 9 || code > 13; // se conservan \t \n \v \f \r
  if (code < 0x7f) return false;
  return (
    code <= 0x9f || // DEL y controles C1
    code === 0xad || // guion blando
    code === 0x61c || // marca de letra árabe (bidi)
    code === 0x200b || // espacio de ancho cero
    code === 0x200e || // marcas de dirección (bidi)
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) || // incrustaciones y anulaciones (bidi)
    (code >= 0x2060 && code <= 0x2064) || // unión de palabras y operadores invisibles
    (code >= 0x2066 && code <= 0x2069) || // aislamientos (bidi)
    code === 0xfeff // marca de orden de bytes
  );
}

/**
 * Quita los caracteres invisibles y los sustitutos desparejados. Los espacios en blanco (tabulador,
 * saltos de línea...) se conservan: los colapsa el último paso.
 */
function removeInvisible(text: string): string {
  const parts: string[] = [];
  let start = 0;
  let removed = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    let drop: boolean;
    if (isHighSurrogate(code)) {
      if (isLowSurrogate(text.charCodeAt(i + 1))) {
        i++; // par sustituto completo
        continue;
      }
      drop = true;
    } else {
      drop = isLowSurrogate(code) || isInvisibleCode(code);
    }
    if (drop) {
      removed = true;
      if (i > start) parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (!removed) return text;
  parts.push(text.slice(start));
  return parts.join('');
}

// --- HTML ------------------------------------------------------------------------------------

/** Etiquetas de línea: al quitarlas no se deja espacio (`<b>Apple</b>, dijo` -> `Apple, dijo`). */
// prettier-ignore
const INLINE_TAGS: ReadonlySet<string> = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'dfn', 'em', 'font', 'i', 'kbd', 'mark',
  'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'tt', 'u', 'var',
  'wbr',
]);

/** Cierre de `<script>` y `<style>`; se usan con `lastIndex` (son lineales: no tienen grupos). */
const SCRIPT_CLOSE = /<\/script(?![A-Za-z0-9])/gi;
const STYLE_CLOSE = /<\/style(?![A-Za-z0-9])/gi;

/** Longitud máxima del nombre de una etiqueta que se mira para saber si es de línea. */
const MAX_TAG_NAME_LOOKUP = 10;

interface TagSpan {
  /** Posición siguiente a la etiqueta; -1 si está sin cerrar (se descarta el resto del texto). */
  end: number;
  /** Si deja un espacio al quitarla. */
  block: boolean;
}

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isAsciiAlphanumeric(code: number): boolean {
  return isAsciiLetter(code) || (code >= 48 && code <= 57);
}

/**
 * Quita las etiquetas HTML (y `<script>`, `<style>` y comentarios con su contenido). Un `<` que no
 * abre una etiqueta (`< `, `<3`, `<<`) se conserva. Cada `<` se examina una vez y cada etiqueta
 * salta hasta su `>`, así que el coste es lineal.
 */
function stripMarkup(text: string): string {
  let lt = text.indexOf('<');
  if (lt === -1) return text;
  const parts: string[] = [];
  let last = 0;
  while (lt !== -1) {
    const tag = readTag(text, lt);
    if (tag === undefined) {
      lt = text.indexOf('<', lt + 1);
      continue;
    }
    parts.push(text.slice(last, lt));
    if (tag.end === -1) {
      last = text.length; // etiqueta sin cerrar: se descarta el resto
      break;
    }
    // Un `<` literal justo antes de la etiqueta quitada no debe quedar pegado a lo que sigue
    // (`<<b>script>` formaría `<script>`): se separan con un espacio.
    parts.push(tag.block || text.charCodeAt(lt - 1) === 0x3c ? ' ' : '');
    last = tag.end;
    lt = text.indexOf('<', last);
  }
  parts.push(text.slice(last));
  return parts.join('');
}

/** Lee la etiqueta que empieza en `lt` (un `<`); `undefined` si ese `<` es texto. */
function readTag(text: string, lt: number): TagSpan | undefined {
  const next = text.charCodeAt(lt + 1);
  if (next === 0x21 /* ! */) {
    if (text.startsWith('<!--', lt)) {
      const close = text.indexOf('-->', lt + 2);
      return { end: close === -1 ? -1 : close + 3, block: true };
    }
    return closeAtGreaterThan(text, lt + 2, true);
  }
  if (next === 0x3f /* ? */) return closeAtGreaterThan(text, lt + 2, true);

  const closing = next === 0x2f; /* / */
  const nameStart = closing ? lt + 2 : lt + 1;
  if (!isAsciiLetter(text.charCodeAt(nameStart))) return undefined;
  let nameEnd = nameStart + 1;
  while (nameEnd < text.length && isAsciiAlphanumeric(text.charCodeAt(nameEnd))) nameEnd++;
  const name =
    nameEnd - nameStart <= MAX_TAG_NAME_LOOKUP ? text.slice(nameStart, nameEnd).toLowerCase() : '';

  if (!closing && (name === 'script' || name === 'style')) {
    const opening = text.indexOf('>', nameEnd);
    if (opening === -1) return { end: -1, block: true };
    const closeTag = name === 'script' ? SCRIPT_CLOSE : STYLE_CLOSE;
    closeTag.lastIndex = opening + 1;
    const found = closeTag.exec(text);
    if (found === null) return { end: -1, block: true };
    return closeAtGreaterThan(text, found.index, true);
  }
  return closeAtGreaterThan(text, nameEnd, !INLINE_TAGS.has(name));
}

function closeAtGreaterThan(text: string, from: number, block: boolean): TagSpan {
  const gt = text.indexOf('>', from);
  return { end: gt === -1 ? -1 : gt + 1, block };
}

// --- Entidades -------------------------------------------------------------------------------

/** Longitud máxima, entre `&` y `;`, de una entidad que se intenta decodificar. */
const MAX_ENTITY_BODY = 32;

/** Letras acentuadas habituales: nombre -> minúscula (la mayúscula se deriva con la inicial en mayúscula). */
// prettier-ignore
const ACCENTED_LETTERS: Readonly<Record<string, string>> = {
  agrave: 'à', aacute: 'á', acirc: 'â', atilde: 'ã', auml: 'ä', aring: 'å', aelig: 'æ',
  ccedil: 'ç', egrave: 'è', eacute: 'é', ecirc: 'ê', euml: 'ë', igrave: 'ì', iacute: 'í',
  icirc: 'î', iuml: 'ï', ntilde: 'ñ', ograve: 'ò', oacute: 'ó', ocirc: 'ô', otilde: 'õ',
  ouml: 'ö', oslash: 'ø', ugrave: 'ù', uacute: 'ú', ucirc: 'û', uuml: 'ü', yacute: 'ý',
};

// prettier-ignore
const NAMED_ENTITIES: ReadonlyMap<string, string> = new Map<string, string>([
  ['amp', '&'], ['AMP', '&'], ['lt', '<'], ['LT', '<'], ['gt', '>'], ['GT', '>'],
  ['quot', '"'], ['QUOT', '"'], ['apos', "'"], ['nbsp', '\u00a0'],
  ['ensp', '\u2002'], ['emsp', '\u2003'], ['thinsp', '\u2009'],
  ['ndash', '–'], ['mdash', '—'], ['lsquo', '‘'], ['rsquo', '’'], ['sbquo', '‚'],
  ['ldquo', '“'], ['rdquo', '”'], ['bdquo', '„'], ['hellip', '…'], ['bull', '•'],
  ['middot', '·'], ['laquo', '«'], ['raquo', '»'], ['prime', '′'], ['Prime', '″'],
  ['euro', '€'], ['pound', '£'], ['yen', '¥'], ['cent', '¢'], ['curren', '¤'],
  ['trade', '™'], ['reg', '®'], ['copy', '©'], ['deg', '°'], ['plusmn', '±'],
  ['times', '×'], ['divide', '÷'], ['sect', '§'], ['para', '¶'], ['micro', 'µ'],
  ['frac12', '½'], ['frac14', '¼'], ['frac34', '¾'], ['iexcl', '¡'], ['iquest', '¿'],
  ['larr', '←'], ['rarr', '→'], ['uarr', '↑'], ['darr', '↓'], ['szlig', 'ß'],
  ['shy', '\u00ad'], ['lrm', '\u200e'], ['rlm', '\u200f'],
  ...Object.entries(ACCENTED_LETTERS).flatMap(([name, letter]): [string, string][] => [
    [name, letter],
    [`${name.charAt(0).toUpperCase()}${name.slice(1)}`, letter.toUpperCase()],
  ]),
  ['yuml', 'ÿ'], ['Yuml', 'Ÿ'],
]);

/** Referencias numéricas 0x80-0x9F: como los navegadores, se leen como Windows-1252. */
// prettier-ignore
const WINDOWS_1252: Readonly<Record<number, string>> = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ',
  0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“',
  0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›',
  0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
};

/**
 * Decodifica las entidades en UNA pasada: lo que sale de una entidad no se vuelve a examinar. Cada
 * `&` mira como mucho los {@link MAX_ENTITY_BODY} caracteres siguientes, así que el coste es lineal.
 */
function decodeEntities(text: string): string {
  let amp = text.indexOf('&');
  if (amp === -1) return text;
  const parts: string[] = [];
  let last = 0;
  while (amp !== -1) {
    const entity = decodeEntityAt(text, amp);
    if (entity === undefined) {
      amp = text.indexOf('&', amp + 1);
      continue;
    }
    parts.push(text.slice(last, amp), entity.value);
    last = entity.end;
    amp = text.indexOf('&', last);
  }
  parts.push(text.slice(last));
  return parts.join('');
}

function decodeEntityAt(text: string, amp: number): { value: string; end: number } | undefined {
  const limit = Math.min(text.length, amp + MAX_ENTITY_BODY + 2);
  let semicolon = -1;
  for (let i = amp + 1; i < limit; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x3b /* ; */) {
      semicolon = i;
      break;
    }
    if (code !== 0x23 /* # */ && !isAsciiAlphanumeric(code)) return undefined;
  }
  if (semicolon <= amp + 1) return undefined;
  const body = text.slice(amp + 1, semicolon);
  const end = semicolon + 1;

  if (body.startsWith('#')) {
    const hex = body.charAt(1) === 'x' || body.charAt(1) === 'X';
    const digits = body.slice(hex ? 2 : 1);
    if (!(hex ? /^[0-9a-fA-F]+$/ : /^[0-9]+$/).test(digits)) return undefined;
    return { value: codePointToText(Number.parseInt(digits, hex ? 16 : 10)), end };
  }
  const value = NAMED_ENTITIES.get(body);
  return value === undefined ? undefined : { value, end };
}

/** Texto de un punto de código; vacío si no es válido (cero, sustitutos, fuera de Unicode). */
function codePointToText(codePoint: number): string {
  if (codePoint >= 0x80 && codePoint <= 0x9f) return WINDOWS_1252[codePoint] ?? '';
  if (codePoint < 1 || codePoint > 0x10ffff) return '';
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return '';
  return String.fromCodePoint(codePoint);
}

// ---------------------------------------------------------------------------------------------
// Titular y resumen
// ---------------------------------------------------------------------------------------------

/** Separadores entre el titular y el nombre del medio (`Titular - Reuters`, `Titular | Reuters`). */
const SOURCE_SEPARATORS = [' - ', ' | ', ' – ', ' — '] as const;

/**
 * Quita del final del titular el sufijo " - Medio" o " | Medio" (también con raya) SOLO si el medio
 * coincide con `source`, sin distinguir mayúsculas. Nunca deja el titular vacío.
 */
export function stripSourceSuffix(headline: string, source: string): string {
  if (source === '') return headline;
  for (const separator of SOURCE_SEPARATORS) {
    const suffixLength = separator.length + source.length;
    if (headline.length <= suffixLength) continue;
    const tail = headline.slice(headline.length - suffixLength);
    if (tail.toLowerCase() === `${separator}${source}`.toLowerCase()) {
      return headline.slice(0, headline.length - suffixLength).trimEnd();
    }
  }
  return headline;
}

/** Deja solo letras y dígitos, en minúsculas: compara textos sin puntuación, espacios ni mayúsculas. */
function fingerprint(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Indica si el resumen no aporta nada sobre el titular: es igual (sin mayúsculas, puntuación ni
 * espacios), es el titular más el nombre del medio, o es un recorte del titular.
 */
function repeatsHeadline(summary: string, headline: string, source: string): boolean {
  const summaryKey = fingerprint(summary);
  const headlineKey = fingerprint(headline);
  const sourceKey = fingerprint(source);
  const withoutSource =
    sourceKey !== '' && summaryKey.endsWith(sourceKey)
      ? summaryKey.slice(0, summaryKey.length - sourceKey.length)
      : summaryKey;
  return withoutSource === '' || headlineKey.includes(withoutSource);
}

/**
 * Resumen limpio: `null` si queda vacío o solo repite el titular; si no, recortado a
 * {@link NEWS_SUMMARY_MAX_LENGTH} caracteres. `headline` ya debe venir limpio y sin el sufijo.
 */
export function cleanNewsSummary(summary: string, headline: string, source: string): string | null {
  const cleaned = cleanNewsText(summary);
  if (cleaned === '' || repeatsHeadline(cleaned, headline, source)) return null;
  return truncateNewsText(cleaned);
}

// ---------------------------------------------------------------------------------------------
// Noticia
// ---------------------------------------------------------------------------------------------

/** ID: entero positivo de 32 bits con signo (un número o una cadena de dígitos sin ceros a la izquierda). */
function toProviderId(value: unknown): number | undefined {
  const id = typeof value === 'string' && /^[1-9][0-9]{0,9}$/.test(value) ? Number(value) : value;
  return typeof id === 'number' && Number.isInteger(id) && id >= 1 && id <= MAX_INT32
    ? id
    : undefined;
}

/** `datetime` (segundos Unix) a fecha; `undefined` si no es finito, anterior a 2000 o muy futuro. */
function toPublishedAt(value: unknown, nowMs: number): Date | undefined {
  const seconds = toNumber(value);
  if (seconds === undefined) return undefined;
  const ms = seconds * 1000;
  if (!Number.isFinite(ms) || ms < MIN_PUBLISHED_MS || ms > nowMs + MAX_FUTURE_MS) return undefined;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** URL http(s) válida y sin usuario ni contraseña, normalizada; `undefined` si no lo es. */
function toHttpUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  if (url.hostname === '' || url.username !== '' || url.password !== '') return undefined;
  return url;
}

/**
 * Convierte una noticia de Finnhub. `undefined` (la descarta, sin lanzar) si no tiene un ID entero
 * positivo de 32 bits, un titular que sobreviva a la limpieza, una URL http(s) válida sin
 * credenciales o una fecha entre el año 2000 y un día después de `nowMs`.
 */
export function mapNewsArticle(raw: unknown, nowMs: number): FinnhubNewsArticle | undefined {
  if (!isRecord(raw)) return undefined;
  const providerId = toProviderId(raw.id);
  const publishedAt = toPublishedAt(raw.datetime, nowMs);
  const url = toHttpUrl(raw.url);
  if (providerId === undefined || publishedAt === undefined || url === undefined) return undefined;

  const cleanSource = typeof raw.source === 'string' ? cleanNewsText(raw.source) : '';
  const source = cleanSource === '' ? url.hostname.replace(/^www\./i, '') : cleanSource;
  const headline =
    typeof raw.headline === 'string' ? stripSourceSuffix(cleanNewsText(raw.headline), source) : '';
  if (headline === '') return undefined;
  const summary =
    typeof raw.summary === 'string' ? cleanNewsSummary(raw.summary, headline, source) : null;
  return { providerId, headline, summary, source, url: url.href, publishedAt };
}

/**
 * Convierte la lista de Finnhub: descarta las noticias inválidas, conserva la primera de las que
 * repiten ID y ordena de la más reciente a la más antigua (a igualdad de fecha, el ID mayor primero).
 */
export function mapNewsArticles(rows: readonly unknown[], nowMs: number): FinnhubNewsArticle[] {
  const seen = new Set<number>();
  const articles: FinnhubNewsArticle[] = [];
  for (const row of rows) {
    const article = mapNewsArticle(row, nowMs);
    if (article === undefined || seen.has(article.providerId)) continue;
    seen.add(article.providerId);
    articles.push(article);
  }
  return articles.sort(
    (a, b) => b.publishedAt.getTime() - a.publishedAt.getTime() || b.providerId - a.providerId,
  );
}
