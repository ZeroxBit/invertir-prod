import { describe, expect, it } from 'vitest';
import { CATEGORY_LABELS, NEWS_FILTERS, newsHref, parseNewsCategory } from './categories';

describe('parseNewsCategory', () => {
  it.each([
    ['generales', 'general'],
    ['cripto', 'crypto'],
    ['divisas', 'forex'],
    ['fusiones', 'merger'],
  ])('?categoria=%s es la categoría %s', (slug, category) => {
    expect(parseNewsCategory(slug)).toBe(category);
  });

  it.each([undefined, '', 'todas', 'general', 'crypto', 'GENERALES', 'cualquier cosa'])(
    'un valor desconocido (%j) equivale a Todas',
    (value) => {
      expect(parseNewsCategory(value)).toBeUndefined();
    },
  );

  it('con el parámetro repetido toma el primero', () => {
    expect(parseNewsCategory(['cripto', 'divisas'])).toBe('crypto');
    expect(parseNewsCategory(['nada', 'cripto'])).toBeUndefined();
  });
});

describe('el antiguo ?categoria=mercados', () => {
  it('ya no es un filtro (nunca se publicó): cae en Todas como cualquier valor desconocido', () => {
    expect(parseNewsCategory('mercados')).toBeUndefined();
    expect(NEWS_FILTERS.map((filter) => filter.slug)).not.toContain('mercados');
  });
});

describe('NEWS_FILTERS', () => {
  it('son, en este orden: Generales, Cripto, Divisas y Fusiones', () => {
    expect(NEWS_FILTERS.map((filter) => [filter.label, filter.slug, filter.category])).toEqual([
      ['Generales', 'generales', 'general'],
      ['Cripto', 'cripto', 'crypto'],
      ['Divisas', 'divisas', 'forex'],
      ['Fusiones', 'fusiones', 'merger'],
    ]);
  });

  it('cada uno se lee bien en "No hay noticias … en los últimos 30 días."', () => {
    expect(
      NEWS_FILTERS.map((filter) => `No hay noticias ${filter.empty} en los últimos 30 días.`),
    ).toEqual([
      'No hay noticias generales en los últimos 30 días.',
      'No hay noticias de cripto en los últimos 30 días.',
      'No hay noticias de divisas en los últimos 30 días.',
      'No hay noticias de fusiones en los últimos 30 días.',
    ]);
  });
});

describe('newsHref', () => {
  it('Todas es /noticias y cada filtro lleva su ?categoria=', () => {
    expect(newsHref()).toBe('/noticias');
    expect(NEWS_FILTERS.map((filter) => newsHref(filter.category))).toEqual([
      '/noticias?categoria=generales',
      '/noticias?categoria=cripto',
      '/noticias?categoria=divisas',
      '/noticias?categoria=fusiones',
    ]);
  });

  it('cada filtro vuelve a la misma categoría al leer su enlace', () => {
    for (const filter of NEWS_FILTERS) {
      expect(
        parseNewsCategory(
          new URL(newsHref(filter.category), 'http://x').searchParams.get('categoria') ?? undefined,
        ),
      ).toBe(filter.category);
    }
  });
});

describe('CATEGORY_LABELS', () => {
  it('etiqueta las cinco categorías de una noticia', () => {
    expect(CATEGORY_LABELS).toEqual({
      general: 'Generales',
      crypto: 'Cripto',
      forex: 'Divisas',
      merger: 'Fusiones',
      company: 'Empresa',
    });
  });
});
