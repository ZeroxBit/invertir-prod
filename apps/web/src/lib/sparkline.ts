export interface SparklineGeometry {
  /** Trazo de la línea (`M x y L x y …`). */
  line: string;
  /** Contorno cerrado hasta la base, para rellenar el área bajo la línea. */
  area: string;
  min: number;
  max: number;
}

export interface SparklineGeometryOptions {
  width: number;
  height: number;
  /** Margen interior en píxeles para que el trazo no se corte en los bordes. */
  padding?: number;
}

const round = (value: number): number => Math.round(value * 100) / 100;

/**
 * Calcula la geometría de una minigráfica en un lienzo de `width` × `height`. Descarta los valores
 * no finitos. Devuelve `null` si quedan menos de 2 puntos. Una serie constante se dibuja como una
 * línea horizontal a media altura.
 */
export function buildSparklineGeometry(
  values: readonly number[],
  { width, height, padding = 1 }: SparklineGeometryOptions,
): SparklineGeometry | null {
  const data = values.filter((value) => Number.isFinite(value));
  if (data.length < 2) return null;

  const min = Math.min(...data);
  const max = Math.max(...data);
  const innerWidth = width - padding * 2;
  const innerHeight = height - padding * 2;
  const range = max - min;

  const points = data.map((value, index) => {
    const x = padding + (index / (data.length - 1)) * innerWidth;
    const y = range === 0 ? height / 2 : padding + (1 - (value - min) / range) * innerHeight;
    return [round(x), round(y)] as const;
  });

  const line = points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x} ${y}`).join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const base = round(height - padding);
  const area = first && last ? `${line} L${last[0]} ${base} L${first[0]} ${base} Z` : '';

  return { line, area, min, max };
}
