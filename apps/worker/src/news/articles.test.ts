import { describe, expect, it } from 'vitest';

import { article, NEWS_NOW } from '../../test/helpers/news';
import { isValidNewsArticle, prepareNews } from './articles';

const DAY_MS = 86_400_000;

describe('isValidNewsArticle', () => {
  it('acepta una noticia correcta, con y sin resumen', () => {
    expect(isValidNewsArticle(article(1))).toBe(true);
    expect(isValidNewsArticle(article(2, { summary: null }))).toBe(true);
  });

  it('rechaza un identificador que no sea un entero positivo que quepa en la columna', () => {
    expect(isValidNewsArticle(article(0))).toBe(false);
    expect(isValidNewsArticle(article(-5))).toBe(false);
    expect(isValidNewsArticle(article(1.5))).toBe(false);
    expect(isValidNewsArticle(article(2_147_483_647))).toBe(true);
    expect(isValidNewsArticle(article(2_147_483_648))).toBe(false);
  });

  it('rechaza titular, fuente o dirección vacíos o solo con espacios', () => {
    expect(isValidNewsArticle(article(1, { headline: '' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { headline: '   ' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { source: ' \n' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { url: '' }))).toBe(false);
  });

  it('exige que la dirección empiece por http:// o https://', () => {
    expect(isValidNewsArticle(article(1, { url: 'http://a.example/x' }))).toBe(true);
    expect(isValidNewsArticle(article(1, { url: 'HTTPS://a.example/x' }))).toBe(true);
    expect(isValidNewsArticle(article(1, { url: 'ftp://a.example/x' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { url: 'javascript:alert(1)' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { url: 'https:// ' }))).toBe(false);
  });

  it('el resumen, si existe, tiene contenido y como mucho 280 caracteres', () => {
    expect(isValidNewsArticle(article(1, { summary: '   ' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { summary: 'a'.repeat(280) }))).toBe(true);
    expect(isValidNewsArticle(article(1, { summary: 'a'.repeat(281) }))).toBe(false);
  });

  it('cuenta caracteres, no unidades UTF-16 (como char_length de Postgres)', () => {
    // 280 emojis son 560 unidades UTF-16 pero 280 caracteres: caben.
    expect(isValidNewsArticle(article(1, { summary: '😀'.repeat(280) }))).toBe(true);
    expect(isValidNewsArticle(article(1, { summary: '😀'.repeat(281) }))).toBe(false);
  });

  it('rechaza lo que Postgres no guarda: el carácter NUL y los sustitutos desparejados', () => {
    expect(isValidNewsArticle(article(1, { headline: 'Titular\u0000roto' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { summary: 'a\u0000b' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { headline: 'roto \uD83D' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { headline: '\uDE00 roto' }))).toBe(false);
    expect(isValidNewsArticle(article(1, { headline: 'bien 😀' }))).toBe(true);
  });

  it('rechaza una fecha inválida', () => {
    expect(isValidNewsArticle(article(1, { publishedAt: new Date('nope') }))).toBe(false);
  });
});

describe('prepareNews', () => {
  const cutoff = new Date(NEWS_NOW.getTime() - 30 * DAY_MS);

  it('quita los repetidos (por identificador) y respeta el orden recibido', () => {
    const result = prepareNews(
      [article(3), article(1), article(3, { headline: 'otra versión' }), article(2)],
      cutoff,
    );
    expect(result.articles.map((item) => item.providerId)).toEqual([3, 1, 2]);
    expect(result.articles[0]?.headline).toBe('Titular 3');
    expect(result.invalid).toBe(0);
  });

  it('descarta y cuenta las inválidas', () => {
    const result = prepareNews([article(1), article(2, { url: 'x' }), article(0)], cutoff);
    expect(result.articles.map((item) => item.providerId)).toEqual([1]);
    expect(result.invalid).toBe(2);
  });

  it('descarta las anteriores al límite de retención, pero guarda las del mismo instante', () => {
    const result = prepareNews(
      [
        article(1, { publishedAt: new Date(cutoff.getTime() - 1) }),
        article(2, { publishedAt: cutoff }),
        article(3, { publishedAt: new Date(cutoff.getTime() + 1) }),
      ],
      cutoff,
    );
    expect(result.articles.map((item) => item.providerId)).toEqual([2, 3]);
    expect(result.expired).toBe(1);
  });

  it('una lista vacía da un resultado vacío', () => {
    expect(prepareNews([], cutoff)).toEqual({ articles: [], invalid: 0, expired: 0 });
  });
});
