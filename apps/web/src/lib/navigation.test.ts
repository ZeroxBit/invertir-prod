import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, isActivePath } from './navigation';

describe('isActivePath', () => {
  it('marca Mercados solo en la portada', () => {
    expect(isActivePath('/', '/')).toBe(true);
    expect(isActivePath('/acciones', '/')).toBe(false);
  });

  it('marca la sección y sus subrutas', () => {
    expect(isActivePath('/acciones', '/acciones')).toBe(true);
    expect(isActivePath('/acciones/AAPL', '/acciones')).toBe(true);
  });

  it('no confunde rutas con el mismo prefijo', () => {
    expect(isActivePath('/acciones-extra', '/acciones')).toBe(false);
    expect(isActivePath('/screener', '/acciones')).toBe(false);
  });
});

describe('NAV_ITEMS', () => {
  it('la sección del filtro se llama «Filtro» y sigue en /screener', () => {
    expect(NAV_ITEMS.find((item) => item.href === '/screener')?.label).toBe('Filtro');
    expect(NAV_ITEMS.map((item) => item.label)).not.toContain('Screener');
  });

  it('define las siete secciones principales, con Portafolio y Alertas al final', () => {
    expect(NAV_ITEMS.map((item) => item.href)).toEqual([
      '/',
      '/acciones',
      '/screener',
      '/calendario',
      '/noticias',
      '/portafolio',
      '/alertas',
    ]);
  });
});
