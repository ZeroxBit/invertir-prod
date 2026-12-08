// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeNews } from '@/lib/news/test-fixtures';
import { NewsListItem } from './news-item';

const item = makeNews(1, {
  headline: 'Fed holds rates steady as inflation cools',
  summary: 'The central bank kept its benchmark rate unchanged on Wednesday.',
  source: 'Reuters',
  url: 'https://www.reuters.com/markets/fed-holds',
  publishedAt: '2026-12-03T20:35:00.000Z',
  category: 'merger',
});

function renderItem(props: Partial<React.ComponentProps<typeof NewsListItem>> = {}) {
  return render(
    <ul>
      <NewsListItem item={item} {...props} />
    </ul>,
  );
}

beforeEach(() => {
  // La zona del "navegador" de la prueba: Lima (GMT-5).
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    timeZone: 'America/Lima',
  } as Intl.ResolvedDateTimeFormatOptions);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('NewsListItem: el enlace', () => {
  it('el titular es un enlace al original que se abre en otra pestaña, sin referer ni opener', () => {
    renderItem();

    const link = screen.getByRole('link');
    expect(link.getAttribute('href')).toBe('https://www.reuters.com/markets/fed-holds');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('lleva el icono de enlace externo y el aviso solo para lectores de pantalla', () => {
    renderItem();

    const link = screen.getByRole('link');
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    const hint = within(link).getByText('(se abre en una pestaña nueva)');
    expect(hint.className).toContain('sr-only');
    expect(link.getAttribute('aria-label')).toBeNull();
    expect(
      screen.getByRole('link', { name: /Fed holds rates steady.*se abre en una pestaña nueva/ }),
    ).toBe(link);
  });

  it('el titular y el resumen están en inglés (lang="en") y el aviso, no', () => {
    const { container } = renderItem();

    const english = [...container.querySelectorAll('[lang="en"]')].map((node) => node.textContent);
    expect(english).toEqual([
      'Fed holds rates steady as inflation cools',
      'The central bank kept its benchmark rate unchanged on Wednesday.',
    ]);
    expect(screen.getByText('(se abre en una pestaña nueva)').closest('[lang]')).toBeNull();
  });

  it.each([
    'javascript:alert(document.cookie)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'ftp://example.com/a',
    '/relativa',
    'esto no es una url',
    '',
  ])('con la URL %j el titular es solo texto, sin enlace', (url) => {
    const { container } = renderItem({ item: { ...item, url } });

    expect(screen.queryByRole('link')).toBeNull();
    expect(container.querySelector('[href]')).toBeNull();
    expect(screen.getByText('Fed holds rates steady as inflation cools')).toBeTruthy();
    expect(screen.queryByText('(se abre en una pestaña nueva)')).toBeNull();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('una URL http (sin s) también se enlaza', () => {
    renderItem({ item: { ...item, url: 'http://example.com/a' } });

    expect(screen.getByRole('link').getAttribute('href')).toBe('http://example.com/a');
  });

  it('un titular con HTML se pinta como texto, no como etiquetas', () => {
    const { container } = renderItem({
      item: { ...item, headline: '<img src=x onerror=alert(1)> Stocks fall' },
    });

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByRole('link').textContent).toContain(
      '<img src=x onerror=alert(1)> Stocks fall',
    );
  });
});

describe('NewsListItem: el medio, la hora y el resumen', () => {
  it('muestra el medio y la hora en la zona del navegador, con <time dateTime>', () => {
    const { container } = renderItem();

    expect(screen.getByText('Reuters')).toBeTruthy();
    const time = container.querySelector('time');
    expect(time?.getAttribute('datetime')).toBe('2026-12-03T20:35:00.000Z');
    expect(time?.textContent).toBe('15:35');
  });

  it('con timeFormat="datetime" añade el día', () => {
    const { container } = renderItem({ timeFormat: 'datetime' });

    expect(container.querySelector('time')?.textContent).toBe('3 dic, 15:35');
  });

  it('el HTML del servidor lleva la hora en UTC y no hay diferencia al hidratar', () => {
    const html = renderToString(
      <ul>
        <NewsListItem item={item} />
      </ul>,
    );

    expect(html).toContain('20:35');
    expect(html).toContain('dateTime="2026-12-03T20:35:00.000Z"');
  });

  it('el resumen se recorta a 2 líneas', () => {
    renderItem();

    const summary = screen.getByText(
      'The central bank kept its benchmark rate unchanged on Wednesday.',
    );
    expect(summary.className).toContain('line-clamp-2');
  });

  it('sin resumen, o si no se pide, no sale', () => {
    renderItem({ item: { ...item, summary: null } });
    expect(document.querySelectorAll('[lang="en"]')).toHaveLength(1);
    cleanup();

    renderItem({ showSummary: false });
    expect(screen.queryByText(/central bank/)).toBeNull();
  });

  it('con showCategory sale la etiqueta de la categoría', () => {
    renderItem({ showCategory: true });

    expect(screen.getByText('Fusiones')).toBeTruthy();
    cleanup();
    renderItem();
    expect(screen.queryByText('Fusiones')).toBeNull();
  });

  it('un medio o un titular larguísimos se pueden partir (no desbordan en el móvil)', () => {
    const word = 'Supercalifragilisticexpialidocious'.repeat(4);
    const { container } = renderItem({
      item: { ...item, source: `${word} Wire`, headline: `Breaking ${word}` },
    });

    expect(
      screen.getByText(`${word} Wire`, { selector: 'span.font-medium' }).parentElement?.className,
    ).toContain('wrap-anywhere');
    expect(container.querySelector('li')?.className).toContain('min-w-0');
    expect(container.querySelector('p')?.className).toContain('wrap-anywhere');
    // Una última palabra larguísima no se pega al icono: no podría partirse y desbordaría.
    expect(container.querySelector('.whitespace-nowrap')).toBeNull();
  });

  it('el icono va pegado a la última palabra del titular (no se queda solo en una línea)', () => {
    const { container } = renderItem();

    const glued = container.querySelector('a .whitespace-nowrap');
    expect(glued?.textContent).toBe('cools');
    expect(glued?.querySelector('svg')).not.toBeNull();
    // El texto del enlace no cambia por ello.
    expect(screen.getByRole('link').textContent).toBe(
      'Fed holds rates steady as inflation cools (se abre en una pestaña nueva)',
    );
  });

  it('un titular de una sola palabra corta también lleva el icono pegado', () => {
    const { container } = renderItem({ item: { ...item, headline: 'Breaking' } });

    expect(container.querySelector('a .whitespace-nowrap')?.textContent).toBe('Breaking');
    expect(screen.getByRole('link').textContent).toBe('Breaking (se abre en una pestaña nueva)');
  });

  it('no lleva imágenes', () => {
    const { container } = renderItem();

    expect(container.querySelector('img, picture, video')).toBeNull();
  });
});
