import { describe, expect, it } from 'vitest';
import { appendPage, compareNews, mergeFirstPage } from './merge';
import { makeNews, newsWithIds } from './test-fixtures';

const window = (ids: number[], nextCursor: string | null) => ({
  items: newsWithIds(...ids),
  nextCursor,
});
const ids = (value: { items: { id: number }[] }) => value.items.map((item) => item.id);

describe('compareNews', () => {
  it('ordena de la más reciente a la más antigua', () => {
    expect(
      newsWithIds(1, 3, 2)
        .sort(compareNews)
        .map((item) => item.id),
    ).toEqual([3, 2, 1]);
  });

  it('con la misma hora manda el id mayor', () => {
    const at = '2026-12-07T10:00:00.000Z';
    const items = [makeNews(5, { publishedAt: at }), makeNews(9, { publishedAt: at })];

    expect(items.sort(compareNews).map((item) => item.id)).toEqual([9, 5]);
  });
});

describe('mergeFirstPage', () => {
  it('sin nada cargado, la página nueva es la lista', () => {
    const merged = mergeFirstPage(window([], null), window([3, 2, 1], 'c1'));

    expect(ids(merged)).toEqual([3, 2, 1]);
    expect(merged.nextCursor).toBe('c1');
  });

  it('une por id lo nuevo con lo cargado y mantiene el orden', () => {
    // Estaban 6..4 (página 1) y 3..1 (página 2); llegan 8, 7 y 6, 5, 4 en la primera página.
    const current = window([6, 5, 4, 3, 2, 1], null);
    const merged = mergeFirstPage(current, window([8, 7, 6, 5, 4], 'nuevo'));

    expect(ids(merged)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
  });

  it('conserva el cursor de lo ya cargado cuando lo cargado llega más atrás', () => {
    const current = window([6, 5, 4, 3, 2, 1], 'viejo');
    const merged = mergeFirstPage(current, window([8, 7, 6, 5, 4], 'cursor-de-la-pagina-nueva'));

    expect(merged.nextCursor).toBe('viejo');
  });

  it('usa el cursor de la página nueva si llega igual de atrás o más', () => {
    const merged = mergeFirstPage(window([4, 3], 'viejo'), window([6, 5, 4, 3], 'nuevo'));

    expect(ids(merged)).toEqual([6, 5, 4, 3]);
    expect(merged.nextCursor).toBe('nuevo');
  });

  it('no repite una noticia compartida y la actualiza con la versión nueva', () => {
    const current = { items: [makeNews(2, { headline: 'Old' })], nextCursor: 'c' };
    const page = { items: [makeNews(3), makeNews(2, { headline: 'Corrected' })], nextCursor: 'c' };

    const merged = mergeFirstPage(current, page);

    expect(ids(merged)).toEqual([3, 2]);
    expect(merged.items.find((item) => item.id === 2)?.headline).toBe('Corrected');
  });

  it('con un hueco (ninguna en común y hay más páginas) sustituye la lista por la página nueva', () => {
    const current = window([6, 5, 4], 'viejo');
    const merged = mergeFirstPage(current, window([30, 29, 28], 'nuevo'));

    expect(ids(merged)).toEqual([30, 29, 28]);
    expect(merged.nextCursor).toBe('nuevo');
  });

  it('sin nada en común pero sin más páginas no hay hueco: se unen', () => {
    const merged = mergeFirstPage(window([2, 1], 'viejo'), window([4, 3], null));

    expect(ids(merged)).toEqual([4, 3, 2, 1]);
  });

  it('una página vacía no borra lo cargado', () => {
    const current = window([3, 2, 1], 'c');

    expect(mergeFirstPage(current, { items: [], nextCursor: null })).toBe(current);
  });

  it('descarta las repetidas de la propia página', () => {
    const page = { items: [makeNews(2), makeNews(2), makeNews(1)], nextCursor: null };

    expect(ids(mergeFirstPage({ items: [], nextCursor: null }, page))).toEqual([2, 1]);
  });
});

describe('appendPage', () => {
  it('añade la página más antigua, sin repetir ninguna, y toma su cursor', () => {
    const merged = appendPage(window([6, 5, 4], 'c1'), window([4, 3, 2], 'c2'));

    expect(ids(merged)).toEqual([6, 5, 4, 3, 2]);
    expect(merged.nextCursor).toBe('c2');
  });

  it('con la última página deja el cursor en null', () => {
    expect(appendPage(window([3, 2], 'c1'), window([1], null)).nextCursor).toBeNull();
  });
});
