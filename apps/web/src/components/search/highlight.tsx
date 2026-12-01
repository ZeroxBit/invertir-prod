const COMBINING_MARKS = /\p{M}/gu;
const STARTS_WITH_MARK = /^\p{M}/u;

/** Minúsculas y sin acentos: `Compañía` → `compania`. */
function fold(text: string): string {
  return text.normalize('NFD').replace(COMBINING_MARKS, '').toLowerCase();
}

export interface TextRange {
  /** Posición inicial en el texto original (incluida). */
  start: number;
  /** Posición final en el texto original (excluida). */
  end: number;
}

/**
 * Primera coincidencia de `query` en `text`, sin distinguir mayúsculas ni acentos, como rango del
 * texto ORIGINAL (para poder resaltarlo). Devuelve `null` si no hay coincidencia o la consulta
 * está vacía.
 */
export function findMatch(text: string, query: string): TextRange | null {
  const needle = fold(query.trim());
  if (needle === '') return null;

  // Texto plegado + para cada carácter plegado, dónde empieza y acaba su carácter original
  // (plegar puede cambiar la longitud: `é` descompuesta, `İ`…).
  let folded = '';
  const starts: number[] = [];
  const ends: number[] = [];
  for (let index = 0; index < text.length;) {
    const char = String.fromCodePoint(text.codePointAt(index) ?? 0);
    const piece = fold(char);
    for (let k = 0; k < piece.length; k++) {
      starts.push(index);
      ends.push(index + char.length);
    }
    folded += piece;
    index += char.length;
  }

  const at = folded.indexOf(needle);
  if (at === -1) return null;

  const start = starts[at];
  let end = ends[at + needle.length - 1];
  if (start === undefined || end === undefined) return null;
  // Que la marca no deje fuera los signos combinantes que siguen (`e` + `´`).
  while (end < text.length && STARTS_WITH_MARK.test(text.slice(end))) end += 1;
  return { start, end };
}

/** Texto con la parte que coincide con la búsqueda dentro de un `<mark>`. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const match = findMatch(text, query);
  if (!match) return <>{text}</>;
  return (
    <>
      {text.slice(0, match.start)}
      <mark className="rounded-sm bg-accent/20 text-foreground">
        {text.slice(match.start, match.end)}
      </mark>
      {text.slice(match.end)}
    </>
  );
}
