import { describe, expect, it } from 'vitest';
import { safeHttpUrl } from './safe-url';

describe('safeHttpUrl', () => {
  it.each(['https://www.reuters.com/markets/a?b=1#c', 'http://example.com/x'])(
    'acepta %s',
    (url) => {
      expect(safeHttpUrl(url)).toBe(url);
    },
  );

  it('ignora los espacios de los extremos', () => {
    expect(safeHttpUrl('  https://example.com/a  ')).toBe('https://example.com/a');
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    ' javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'ftp://example.com/a',
    'vbscript:msgbox(1)',
    '//example.com/a',
    '/ruta/relativa',
    'no es una url',
    '',
  ])('rechaza %j', (url) => {
    expect(safeHttpUrl(url)).toBeNull();
  });
});
