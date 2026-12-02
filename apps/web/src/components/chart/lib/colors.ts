/**
 * Paleta de las series de los indicadores (medias, bandas, osciladores). Son 12 colores, tantos
 * como indicadores caben a la vez (8 superpuestos y 4 paneles), y cada indicador conserva el suyo.
 * Los 6 primeros son los más distintos entre sí. Ninguno se parece al verde, al rojo ni al azul
 * petróleo del tema (velas y línea de precio). Hay una versión oscura y otra clara, con contraste
 * suficiente sobre `--surface` en cada tema.
 */
export const SERIES_PALETTE_LIGHT: readonly string[] = [
  '#7c3aed', // violeta
  '#b45309', // ámbar
  '#2563eb', // azul
  '#db2777', // rosa
  '#0e7490', // cian
  '#4d7c0f', // oliva
  '#c2410c', // naranja
  '#475569', // pizarra
  '#4338ca', // índigo
  '#a21caf', // fucsia
  '#0f766e', // verde azulado
  '#92400e', // marrón
];

export const SERIES_PALETTE_DARK: readonly string[] = [
  '#a78bfa',
  '#fbbf24',
  '#60a5fa',
  '#f472b6',
  '#22d3ee',
  '#a3e635',
  '#fb923c',
  '#94a3b8',
  '#818cf8',
  '#e879f9',
  '#2dd4bf',
  '#d6a15f',
];

/** Número de colores de la paleta (y de posiciones posibles de un indicador). */
export const SERIES_PALETTE_SIZE = SERIES_PALETTE_LIGHT.length;

/** Color de la posición `slot` de la paleta (da la vuelta si se pasa). */
export function seriesColor(palette: readonly string[], slot: number): string {
  const size = palette.length;
  return palette[((slot % size) + size) % size] as string;
}

/** Segundo color de un indicador con dos líneas (señal del MACD, %D): lejos del primero. */
export function secondarySeriesColor(palette: readonly string[], slot: number): string {
  return seriesColor(palette, slot + 4);
}

/** Colores del gráfico, salidos de los tokens CSS de `globals.css`. */
export interface ChartTheme {
  /** Tema oscuro (decide la versión de la paleta de series). */
  dark: boolean;
  /** Paleta de las series de los indicadores en este tema. */
  palette: readonly string[];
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
  dark: false,
  palette: SERIES_PALETTE_LIGHT,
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

/** Luminancia relativa (0 a 1) de un color `#rgb` o `#rrggbb`; `null` si no se entiende. */
export function luminance(color: string): number | null {
  const rgba = withAlpha(color, 1);
  const match = /^rgba\(\s*([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(rgba);
  if (!match) return null;
  const channel = (text: string) => {
    const value = Number(text) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel(match[1] as string) +
    0.7152 * channel(match[2] as string) +
    0.0722 * channel(match[3] as string)
  );
}

/**
 * Lee los tokens de diseño con `getComputedStyle` del elemento (hereda los de `:root` o `.dark`).
 * Un token vacío o inexistente se sustituye por el color de {@link FALLBACK_THEME}.
 */
export function readChartTheme(element: Element): ChartTheme {
  const style = getComputedStyle(element);
  const token = (name: string, fallback: string): string =>
    style.getPropertyValue(name).trim() || fallback;
  // Tema oscuro: lo dice `color-scheme` (`.dark` lo fija) o, si no, la luminosidad de la superficie.
  const surface = luminance(token('--surface', '#ffffff'));
  const scheme = style.colorScheme;
  const dark = scheme === 'dark' || (scheme !== 'light' && surface !== null && surface < 0.3);
  return {
    dark,
    palette: dark ? SERIES_PALETTE_DARK : SERIES_PALETTE_LIGHT,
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
