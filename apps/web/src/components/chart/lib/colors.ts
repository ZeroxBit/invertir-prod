/** Colores del gráfico, salidos de los tokens CSS de `globals.css`. */
export interface ChartTheme {
  /** Texto de los ejes (`--muted-foreground`). */
  text: string;
  /** Rejilla: el borde, muy suave (`--border`). */
  grid: string;
  /** Línea de los ejes y separador de paneles (`--border`). */
  border: string;
  /** Crosshair y su etiqueta (`--muted-foreground`). */
  crosshair: string;
  /** Velas que suben (`--positive`). */
  up: string;
  /** Velas que bajan (`--negative`). */
  down: string;
  /** Línea y área (`--accent`). */
  accent: string;
  /** Tipografía de la página, para que los ejes coincidan con ella. */
  fontFamily: string;
}

/** Colores si falta el token (en jsdom, o antes de cargar el CSS): los del tema claro. */
export const FALLBACK_THEME: ChartTheme = {
  text: '#556070',
  grid: '#d9dee5',
  border: '#d9dee5',
  crosshair: '#556070',
  up: '#0b7a45',
  down: '#c42b33',
  accent: '#0b6a88',
  fontFamily: 'system-ui, sans-serif',
};

/** Convierte `#rgb`, `#rrggbb`, `rgb()` o `rgba()` a `rgba(r, g, b, alpha)`; otro formato queda igual. */
export function withAlpha(color: string, alpha: number): string {
  const value = color.trim();
  const a = Math.min(1, Math.max(0, alpha));

  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value)?.[1];
  if (hex) {
    const full =
      hex.length === 3
        ? hex
            .split('')
            .map((char) => char + char)
            .join('')
        : hex;
    const r = parseInt(full.slice(0, 2), 16);
    const g = parseInt(full.slice(2, 4), 16);
    const b = parseInt(full.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(value);
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${a})`;

  return color;
}

/**
 * Lee los tokens de diseño con `getComputedStyle` del elemento (hereda los de `:root` o `.dark`).
 * Un token vacío o inexistente se sustituye por el color de {@link FALLBACK_THEME}.
 */
export function readChartTheme(element: Element): ChartTheme {
  const style = getComputedStyle(element);
  const token = (name: string, fallback: string): string =>
    style.getPropertyValue(name).trim() || fallback;
  return {
    text: token('--muted-foreground', FALLBACK_THEME.text),
    grid: token('--border', FALLBACK_THEME.grid),
    border: token('--border', FALLBACK_THEME.border),
    crosshair: token('--muted-foreground', FALLBACK_THEME.crosshair),
    up: token('--positive', FALLBACK_THEME.up),
    down: token('--negative', FALLBACK_THEME.down),
    accent: token('--accent', FALLBACK_THEME.accent),
    fontFamily: style.fontFamily.trim() || FALLBACK_THEME.fontFamily,
  };
}
