import { describe, expect, it } from 'vitest';

import { toNewsItem } from './news.mapper';
import type { NewsArticleRecord } from './news.types';

describe('toNewsItem', () => {
  const record: NewsArticleRecord = {
    id: 7,
    headline: 'Fed holds rates steady',
    summary: 'The Federal Reserve left rates unchanged.',
    source: 'Reuters',
    url: 'https://finnhub.io/api/news?id=abc',
    publishedAt: new Date('2026-12-08T15:30:45.123Z'),
    category: 'general',
  };

  it('devuelve los campos del contrato con la fecha en ISO 8601', () => {
    expect(toNewsItem(record)).toEqual({
      id: 7,
      headline: 'Fed holds rates steady',
      summary: 'The Federal Reserve left rates unchanged.',
      source: 'Reuters',
      url: 'https://finnhub.io/api/news?id=abc',
      publishedAt: '2026-12-08T15:30:45.123Z',
      category: 'general',
    });
  });

  it('un resumen nulo sigue siendo null y no sobra ningún campo', () => {
    const item = toNewsItem({ ...record, summary: null, category: 'company' });
    expect(item.summary).toBeNull();
    expect(item.category).toBe('company');
    expect(Object.keys(item).sort()).toEqual([
      'category',
      'headline',
      'id',
      'publishedAt',
      'source',
      'summary',
      'url',
    ]);
  });

  it('no deja pasar campos de más de la fila', () => {
    const item = toNewsItem({
      ...record,
      providerId: 99,
      createdAt: new Date(),
    } as NewsArticleRecord);
    expect(item).not.toHaveProperty('providerId');
    expect(item).not.toHaveProperty('createdAt');
  });
});
