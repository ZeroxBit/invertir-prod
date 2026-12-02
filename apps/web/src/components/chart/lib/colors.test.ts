// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  FALLBACK_THEME,
  SERIES_PALETTE_DARK,
  SERIES_PALETTE_LIGHT,
  SERIES_PALETTE_SIZE,
  luminance,
  readChartTheme,
  secondarySeriesColor,
  seriesColor,
  withAlpha,
} from './colors';

describe('withAlpha', () => {
  it('convierte los hexadecimales de 6 y de 3 dígitos', () => {
    expect(withAlpha('#0b7a45', 0.5)).toBe('rgba(11, 122, 69, 0.5)');
    expect(withAlpha('#fff', 0.2)).toBe('rgba(255, 255, 255, 0.2)');
  });

  it('acepta rgb() y rgba(), con o sin comas', () => {
    expect(withAlpha('rgb(1, 2, 3)', 0.4)).toBe('rgba(1, 2, 3, 0.4)');
    expect(withAlpha('rgba(1, 2, 3, 1)', 0.4)).toBe('rgba(1, 2, 3, 0.4)');
    expect(withAlpha('rgb(1 2 3)', 0.4)).toBe('rgba(1, 2, 3, 0.4)');
  });

  it('limita el alfa a 0-1 y deja igual lo que no entiende', () => {
    expect(withAlpha('#000000', 3)).toBe('rgba(0, 0, 0, 1)');
    expect(withAlpha('#000000', -1)).toBe('rgba(0, 0, 0, 0)');
    expect(withAlpha('transparent', 0.5)).toBe('transparent');
  });
});

describe('readChartTheme', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('style');
  });

  it('lee los tokens CSS del elemento', () => {
    const root = document.documentElement;
    root.style.setProperty('--positive', ' #00aa00 ');
    root.style.setProperty('--negative', '#aa0000');
    root.style.setProperty('--accent', '#0000aa');
    root.style.setProperty('--border', '#cccccc');
    root.style.setProperty('--muted-foreground', '#777777');

    expect(readChartTheme(root)).toMatchObject({
      up: '#00aa00',
      down: '#aa0000',
      accent: '#0000aa',
      grid: '#cccccc',
      border: '#cccccc',
      text: '#777777',
      crosshair: '#777777',
    });
  });

  it('usa los colores del tema claro si falta un token', () => {
    expect(readChartTheme(document.documentElement)).toEqual({
      ...FALLBACK_THEME,
      fontFamily: expect.any(String),
    });
  });
});

describe('paleta de series', () => {
  it('tiene tantos colores como indicadores caben (8 superpuestos + 4 paneles), en claro y en oscuro', () => {
    expect(SERIES_PALETTE_SIZE).toBe(12);
    expect(SERIES_PALETTE_DARK).toHaveLength(SERIES_PALETTE_LIGHT.length);
  });

  it('ningún color se repite dentro de una paleta', () => {
    expect(new Set(SERIES_PALETTE_LIGHT).size).toBe(SERIES_PALETTE_LIGHT.length);
    expect(new Set(SERIES_PALETTE_DARK).size).toBe(SERIES_PALETTE_DARK.length);
  });

  it('son hexadecimales y distintas del verde, el rojo y el azul petróleo del tema', () => {
    const reserved = ['#0b7a45', '#c42b33', '#0b6a88', '#3dbb7e', '#f4726f', '#4fb4d6'];
    for (const color of [...SERIES_PALETTE_LIGHT, ...SERIES_PALETTE_DARK]) {
      expect(color).toMatch(/^#[0-9a-f]{6}$/);
      expect(reserved).not.toContain(color);
    }
  });

  it('los colores de la paleta clara se leen sobre blanco y los de la oscura sobre fondo oscuro', () => {
    // Contraste mínimo con la superficie de cada tema (3:1 para elementos gráficos, WCAG 1.4.11).
    const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const light = luminance('#ffffff') ?? 1;
    const dark = luminance('#151b23') ?? 0;
    for (const color of SERIES_PALETTE_LIGHT) {
      expect(ratio(luminance(color) ?? 0, light)).toBeGreaterThanOrEqual(3);
    }
    for (const color of SERIES_PALETTE_DARK) {
      expect(ratio(luminance(color) ?? 0, dark)).toBeGreaterThanOrEqual(3);
    }
  });

  it('seriesColor da la vuelta si se pasa de la paleta', () => {
    expect(seriesColor(SERIES_PALETTE_LIGHT, 0)).toBe(SERIES_PALETTE_LIGHT[0]);
    expect(seriesColor(SERIES_PALETTE_LIGHT, 12)).toBe(SERIES_PALETTE_LIGHT[0]);
    expect(seriesColor(SERIES_PALETTE_LIGHT, -1)).toBe(SERIES_PALETTE_LIGHT[11]);
  });

  it('el segundo color de un indicador es otro color', () => {
    for (let slot = 0; slot < SERIES_PALETTE_SIZE; slot += 1) {
      expect(secondarySeriesColor(SERIES_PALETTE_LIGHT, slot)).not.toBe(
        seriesColor(SERIES_PALETTE_LIGHT, slot),
      );
    }
  });

  it('el tema claro por defecto usa la paleta clara', () => {
    expect(FALLBACK_THEME.dark).toBe(false);
    expect(FALLBACK_THEME.palette).toBe(SERIES_PALETTE_LIGHT);
  });
});

describe('luminance y detección del tema oscuro', () => {
  it('luminancia: blanco 1, negro 0, y null si no se entiende', () => {
    expect(luminance('#ffffff')).toBeCloseTo(1, 5);
    expect(luminance('#000000')).toBeCloseTo(0, 5);
    expect(luminance('#fff')).toBeCloseTo(1, 5);
    expect(luminance('rgb(255, 255, 255)')).toBeCloseTo(1, 5);
    expect(luminance('transparent')).toBeNull();
  });

  it('una superficie oscura da el tema oscuro con la paleta oscura', () => {
    document.documentElement.style.setProperty('--surface', '#151b23');
    const theme = readChartTheme(document.documentElement);

    expect(theme.dark).toBe(true);
    expect(theme.palette).toBe(SERIES_PALETTE_DARK);
  });

  it('una superficie clara da el tema claro', () => {
    document.documentElement.style.setProperty('--surface', '#ffffff');
    const theme = readChartTheme(document.documentElement);

    expect(theme.dark).toBe(false);
    expect(theme.palette).toBe(SERIES_PALETTE_LIGHT);
  });
});
