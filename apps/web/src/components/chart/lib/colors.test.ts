// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { FALLBACK_THEME, readChartTheme, withAlpha } from './colors';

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
