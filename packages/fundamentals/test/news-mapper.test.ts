import { describe, expect, it } from 'vitest';

import {
  NEWS_SUMMARY_MAX_LENGTH,
  cleanNewsSummary,
  cleanNewsText,
  mapNewsArticle,
  mapNewsArticles,
  repairMojibake,
  stripSourceSuffix,
  truncateNewsText,
} from '../src';

const NOW_MS = Date.parse('2026-12-07T10:00:00Z');
const NOW_S = NOW_MS / 1000;

/** Noticia válida con la forma de la respuesta real de Finnhub; los tests sobrescriben campos. */
function raw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    category: 'top news',
    datetime: NOW_S - 600,
    headline: 'Globex Logistics trims delivery times',
    id: 143_210_012,
    image: '',
    related: '',
    source: 'Example Wire',
    summary: 'Delivery times fell for a third straight month.',
    url: 'https://news.example.com/markets/globex',
    ...overrides,
  };
}

/** ¿Queda algún sustituto desparejado? (Postgres lo rechazaría al guardar el texto.) */
function hasLoneSurrogate(text: string): boolean {
  return /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text);
}

describe('cleanNewsText: espacios y texto normal', () => {
  it('deja intacto un texto limpio', () => {
    expect(cleanNewsText('Shares rose 3.5% on Monday.')).toBe('Shares rose 3.5% on Monday.');
    expect(cleanNewsText('')).toBe('');
  });

  it('colapsa espacios, tabuladores, saltos de línea y espacios duros', () => {
    expect(cleanNewsText('  a \t b\nc\r\nd\u00a0\u00a0e\u2003f  ')).toBe('a b c d e f');
    expect(cleanNewsText(' \n\t ')).toBe('');
  });
});

describe('cleanNewsText: etiquetas HTML', () => {
  it('los bloques dejan un espacio: no se pegan las palabras', () => {
    expect(cleanNewsText('<p dir="ltr">One</p><p dir="ltr">Two</p>')).toBe('One Two');
    expect(cleanNewsText('one<br>two<br/>three<BR />four')).toBe('one two three four');
    expect(cleanNewsText('<div>a</div><ul><li>b</li><li>c</li></ul>')).toBe('a b c');
    expect(cleanNewsText('a<custom-tag>b</custom-tag>c')).toBe('a b c');
  });

  it('las etiquetas de línea no dejan espacio (no parten palabras ni apartan la puntuación)', () => {
    expect(cleanNewsText('<b>Apple</b>, said <i>Tim</i>.')).toBe('Apple, said Tim.');
    expect(cleanNewsText('un<b>a</b>')).toBe('una');
    expect(cleanNewsText('<a href="https://x.example/?a=1&amp;b=2" target="_blank">link</a>')).toBe(
      'link',
    );
  });

  it('quita script, style y comentarios con su contenido', () => {
    expect(cleanNewsText('a<script>var x = "<b>";</script>b')).toBe('a b');
    expect(cleanNewsText('a<SCRIPT type="text/javascript">alert(1)</SCRIPT >b')).toBe('a b');
    expect(cleanNewsText('a<style media="x">.p{color:red}</style>b')).toBe('a b');
    expect(cleanNewsText('a<!-- oculto <b>x</b> -->b')).toBe('a b');
    expect(cleanNewsText('a<!---->b<!-->c-->d')).toBe('a b c-->d');
    // `<scripty>` no es un script: solo se quita la etiqueta.
    expect(cleanNewsText('a<scripty>b</scripty>c')).toBe('a b c');
  });

  it('quita el doctype y las instrucciones de proceso', () => {
    expect(cleanNewsText('<!DOCTYPE html><p>x</p>')).toBe('x');
    expect(cleanNewsText('<?xml version="1.0"?>x')).toBe('x');
  });

  it('una etiqueta, script o comentario sin cerrar descarta el resto, como los navegadores', () => {
    expect(cleanNewsText('Hello <b')).toBe('Hello');
    expect(cleanNewsText('Hello <a href="https://x.example/story')).toBe('Hello');
    expect(cleanNewsText('Hello <script>alert(1)')).toBe('Hello');
    expect(cleanNewsText('Hello <script>alert(1)</script')).toBe('Hello');
    expect(cleanNewsText('Hello <!-- sin cerrar')).toBe('Hello');
    expect(cleanNewsText('Hello </p')).toBe('Hello');
  });

  it('un < que no abre una etiqueta se conserva', () => {
    for (const text of [
      'A < B',
      '2 < 3 and 4 > 1',
      'a <= b',
      'Shares fell <3% after the report',
      'x<< y',
      '<>',
      '< b >',
      'price <$5',
      'a </ b',
      'ends with <',
    ]) {
      expect(cleanNewsText(text), text).toBe(text);
    }
  });

  it('un < pegado a una letra que no se cierra con > es una etiqueta a medias: se descarta con el resto', () => {
    expect(cleanNewsText('P/E of x<y and more text')).toBe('P/E of x');
    expect(cleanNewsText('a<b>c')).toBe('ac');
  });

  it('S&P 500 y otros & que no son entidades sobreviven', () => {
    for (const text of [
      'S&P 500 futures rose',
      'AT&T and Q&A',
      'A & B',
      '&',
      'fish &chips; here',
      'rock &roll',
      'R&D; spending',
      '&;',
      '&#;',
      '&#xZZ;',
      '&#12a;',
      '&amp without semicolon',
      '&unknownentity;',
      '&Amp;',
    ]) {
      expect(cleanNewsText(text), text).toBe(text);
    }
  });
});

describe('cleanNewsText: entidades', () => {
  it.each([
    ['&amp;', '&'],
    ['&lt;', '<'],
    ['&gt;', '>'],
    ['&quot;', '"'],
    ['&apos;', "'"],
    ['&nbsp;', ''], // espacio duro: lo colapsa el recorte
    ['&ndash;', '–'],
    ['&mdash;', '—'],
    ['&lsquo;', '‘'],
    ['&rsquo;', '’'],
    ['&ldquo;', '“'],
    ['&rdquo;', '”'],
    ['&hellip;', '…'],
    ['&euro;', '€'],
    ['&pound;', '£'],
    ['&yen;', '¥'],
    ['&cent;', '¢'],
    ['&trade;', '™'],
    ['&reg;', '®'],
    ['&copy;', '©'],
    ['&deg;', '°'],
    ['&eacute;', 'é'],
    ['&Eacute;', 'É'],
    ['&ntilde;', 'ñ'],
    ['&uuml;', 'ü'],
    ['&szlig;', 'ß'],
  ])('%s', (entity, expected) => {
    expect(cleanNewsText(`a ${entity} b`)).toBe(`a ${expected} b`.replace('a  b', 'a b'));
  });

  it('numéricas decimales y hexadecimales', () => {
    expect(cleanNewsText('It&#39;s &#34;fine&#34;')).toBe('It\'s "fine"');
    expect(cleanNewsText('&#x27;a&#X27; &#x2019;')).toBe("'a' ’");
    expect(cleanNewsText('&#8217; &#x20AC;5 &#0065;')).toBe('’ €5 A');
    expect(cleanNewsText('rocket &#128640; and &#x1F680;')).toBe('rocket 🚀 and 🚀');
  });

  it('las referencias 0x80-0x9F se leen como Windows-1252, como los navegadores', () => {
    expect(cleanNewsText('Apple&#146;s &#147;phone&#148; &#150; &#128;5')).toBe(
      'Apple’s “phone” – €5',
    );
    expect(cleanNewsText('a&#129;b')).toBe('ab'); // 0x81 no está definido: se descarta
  });

  it('un punto de código inválido se descarta sin lanzar y deja el resto del texto', () => {
    for (const entity of [
      '&#0;',
      '&#55296;', // sustituto
      '&#xD800;',
      '&#xDFFF;',
      '&#1114112;', // fuera de Unicode
      '&#x110000;',
      '&#99999999999999999999;',
      '&#xFFFFFFFFFFFFFFFFFFFF;',
      '&#0000000000000000000000000;',
    ]) {
      expect(() => cleanNewsText(`a${entity}b`), entity).not.toThrow();
      expect(cleanNewsText(`a${entity}b`), entity).toBe('ab');
    }
  });

  it('decodifica una sola vez: no hay doble decodificación', () => {
    expect(cleanNewsText('&amp;lt;')).toBe('&lt;');
    expect(cleanNewsText('&amp;amp;')).toBe('&amp;');
    expect(cleanNewsText('&amp;#39;')).toBe('&#39;');
    expect(cleanNewsText('&amp;lt;b&amp;gt;hola&amp;lt;/b&amp;gt;')).toBe(
      '&lt;b&gt;hola&lt;/b&gt;',
    );
    expect(cleanNewsText('&#38;#39;')).toBe('&#39;');
  });

  it('un &lt; decodificado que no abre una etiqueta se conserva', () => {
    expect(cleanNewsText('1 &lt; 2 &amp;&amp; 3 &gt; 2')).toBe('1 < 2 && 3 > 2');
    expect(cleanNewsText('I &lt;3 stocks')).toBe('I <3 stocks');
  });
});

describe('cleanNewsText: HTML escapado', () => {
  it('no deja etiquetas a la vista', () => {
    expect(cleanNewsText('&lt;b&gt;hola&lt;/b&gt;')).toBe('hola');
    expect(cleanNewsText('&lt;p&gt;a&lt;/p&gt;&lt;p&gt;b&lt;/p&gt;')).toBe('a b');
    expect(cleanNewsText('x&lt;br&gt;y&lt;br/&gt;z')).toBe('x y z');
    expect(cleanNewsText('&#60;b&#62;hola&#x3C;/b&#x3E;')).toBe('hola');
    expect(cleanNewsText('&lt;script&gt;alert(1)&lt;/script&gt;ok')).toBe('ok');
    expect(cleanNewsText('&lt;!-- nota --&gt;ok')).toBe('ok');
  });

  it('mezcla de HTML real y escapado', () => {
    expect(cleanNewsText('<p>&lt;b&gt;hola&lt;/b&gt; &amp; adiós</p>')).toBe('hola & adiós');
  });
});

describe('cleanNewsText: caracteres de control y de dirección', () => {
  it('quita los de control, pero no los espacios', () => {
    expect(cleanNewsText('a\u0000b\u0007c\u001bd\u007fe\u0085f\u009fg')).toBe('abcdefg');
    expect(cleanNewsText('a\u000bb\u000cc')).toBe('a b c');
  });

  it('quita los de dirección bidi y los invisibles de ancho cero', () => {
    expect(cleanNewsText('\u202eevil\u202c \u2066x\u2069 \u200ey\u200f \u061cz')).toBe(
      'evil x y z',
    );
    expect(cleanNewsText('zero\u200bwidth\u2060join\ufeff\u00adx')).toBe('zerowidthjoinx');
  });

  it('el HTML camuflado con caracteres invisibles tampoco sobrevive', () => {
    expect(cleanNewsText('<\u200bscript>alert(1)</script>ok')).toBe('ok');
    expect(cleanNewsText('&lt;&#8203;script&gt;x&lt;/script&gt;ok')).toBe('ok');
    expect(cleanNewsText('<\u0000b>x</b>')).toBe('x');
  });

  it('las entidades que producen caracteres de control o bidi los pierden', () => {
    expect(cleanNewsText('a&#8238;b&#x200F;c&#0;d&#7;e&#x202E;f')).toBe('abcdef');
    expect(cleanNewsText('a&shy;b&lrm;c&rlm;d')).toBe('abcd');
  });

  it('quita los sustitutos desparejados y respeta los pares', () => {
    expect(cleanNewsText('\ud800x\udc00y\ud83d')).toBe('xy');
    expect(cleanNewsText('go 🚀 now')).toBe('go 🚀 now');
    expect(hasLoneSurrogate(cleanNewsText('\ud83dx\ude80 🚀'))).toBe(false);
  });
});

describe('cleanNewsText: no se pueden formar etiquetas nuevas al quitar otras', () => {
  it('un < literal pegado a una etiqueta quitada se separa con un espacio', () => {
    const out = cleanNewsText('<<b>script>alert(1)</script>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('</script');
    expect(cleanNewsText('<<b>/b>')).not.toContain('</b');
    expect(cleanNewsText('<<!-- x -->!-- y -->z')).not.toContain('<!--');
    // Escapado: la segunda pasada es la última y no puede dejar una etiqueta formada.
    for (const escaped of [
      '&lt;&lt;b&gt;script&gt;alert(1)&lt;/script&gt;',
      '&lt;&lt;i&gt;/b&gt;',
      '&lt;&lt;!-- x --&gt;!-- y --&gt;z',
    ]) {
      expect(cleanNewsText(escaped), escaped).not.toMatch(/<\/?[a-z!]/i);
    }
  });
});

describe('cleanNewsText: entradas hostiles de 100 000 caracteres (tiempo lineal)', () => {
  const SIZE = 100_000;
  const hostile: [string, string][] = [
    ['< repetido', '<'.repeat(SIZE)],
    ['& repetido', '&'.repeat(SIZE)],
    ['&# repetido', '&#'.repeat(SIZE / 2)],
    ['&#x repetido', '&#x'.repeat(Math.floor(SIZE / 3))],
    ['&amp repetido sin punto y coma', '&amp'.repeat(SIZE / 4)],
    ['&amp; repetido', '&amp;'.repeat(SIZE / 5)],
    ['&a; repetido', '&a;'.repeat(Math.floor(SIZE / 3))],
    ['etiquetas sin cerrar', '<a '.repeat(Math.floor(SIZE / 3))],
    ['<a repetido con un > al final', `${'<a'.repeat(SIZE / 2)}>`],
    ['etiquetas cerradas', '<b>x'.repeat(SIZE / 4)],
    ['bloques cerrados', '<p>x</p>'.repeat(SIZE / 8)],
    ['comentarios sin cerrar', '<!--'.repeat(SIZE / 4)],
    ['comentarios cerrados', '<!--x-->'.repeat(SIZE / 8)],
    ['scripts sin cerrar', '<script>'.repeat(SIZE / 8)],
    ['scripts cerrados', '<script>x</script>'.repeat(Math.floor(SIZE / 18))],
    ['</script sin >', `<script>${'</script'.repeat(SIZE / 8)}`],
    ['< seguido de < y etiqueta', '<<b>'.repeat(SIZE / 4)],
    ['una sola palabra enorme tras <', `<${'a'.repeat(SIZE)}`],
    ['nombre de etiqueta enorme', `<${'a'.repeat(SIZE)}>`],
    ['HTML escapado repetido', '&lt;b&gt;x'.repeat(SIZE / 10)],
    ['< escapado repetido', '&lt;'.repeat(SIZE / 4)],
    ['etiquetas escapadas sin cerrar', '&lt;a '.repeat(Math.floor(SIZE / 6))],
    ['espacios', ' '.repeat(SIZE)],
    ['control', '\u0000'.repeat(SIZE)],
    ['sustitutos desparejados', '\ud800'.repeat(SIZE)],
    ['bidi', '\u202e'.repeat(SIZE)],
    ['espacios y etiquetas alternados', '< > '.repeat(SIZE / 4)],
  ];

  it.each(hostile)('%s', (_name, input) => {
    expect(input.length).toBeLessThanOrEqual(SIZE + 10);
    const started = performance.now();
    const output = cleanNewsText(input);
    const elapsed = performance.now() - started;
    expect(typeof output).toBe('string');
    expect(elapsed).toBeLessThan(250);
  });

  it('el resultado de las más delicadas es el esperado', () => {
    expect(cleanNewsText('<'.repeat(1000))).toBe('<'.repeat(1000));
    expect(cleanNewsText('&'.repeat(1000))).toBe('&'.repeat(1000));
    expect(cleanNewsText('<a '.repeat(1000))).toBe('');
    expect(cleanNewsText('<b>x'.repeat(1000))).toBe('x'.repeat(1000));
    expect(cleanNewsText('&amp;'.repeat(1000))).toBe('&'.repeat(1000));
    expect(cleanNewsText('&lt;a&gt;'.repeat(1000))).toBe('');
    expect(cleanNewsText('<script>x</script>'.repeat(1000))).toBe('');
  });
});

describe('truncateNewsText', () => {
  it('el máximo del resumen es 280', () => {
    expect(NEWS_SUMMARY_MAX_LENGTH).toBe(280);
  });

  it('no toca un texto que cabe (280 o menos)', () => {
    const exact = 'a'.repeat(280);
    expect(truncateNewsText(exact)).toBe(exact);
    expect(truncateNewsText('')).toBe('');
    expect(truncateNewsText('corto')).toBe('corto');
  });

  it('recorta contando la elipsis y en límite de palabra', () => {
    const text = 'aaaa '.repeat(100).trim();
    const out = truncateNewsText(text);
    expect(out.length).toBe(280);
    expect(out.endsWith('aaaa…')).toBe(true);
    expect(text.startsWith(out.slice(0, -1))).toBe(true);

    // Si el corte cae dentro de una palabra, retrocede al espacio anterior.
    const words = `${'word '.repeat(60)}${'x'.repeat(40)} fin`;
    const cut = truncateNewsText(words);
    expect(cut.endsWith('word…')).toBe(true);
    expect(cut.length).toBeLessThanOrEqual(280);
  });

  it('una sola palabra enorme se corta por la mitad', () => {
    expect(truncateNewsText('x'.repeat(1000))).toBe(`${'x'.repeat(279)}…`);
  });

  it('quita los espacios y signos de separación finales antes de la elipsis', () => {
    expect(truncateNewsText(`${'a'.repeat(270)}, ${'b'.repeat(30)}`)).toBe(`${'a'.repeat(270)}…`);
    expect(truncateNewsText(`${'a'.repeat(270)} - ${'b'.repeat(30)}`)).toBe(`${'a'.repeat(270)}…`);
  });

  it('usa el máximo indicado', () => {
    expect(truncateNewsText('hello world foo', 10)).toBe('hello…');
    expect(truncateNewsText('hello world foo', 15)).toBe('hello world foo');
  });

  it('no parte un par sustituto', () => {
    // La mitad alta del emoji cae en el último hueco: el emoji entero se queda fuera.
    const high = truncateNewsText(`${'a'.repeat(278)}🚀 tail`);
    expect(high).toBe(`${'a'.repeat(278)}…`);
    expect(hasLoneSurrogate(high)).toBe(false);
    // Cabe entero: se conserva.
    const fits = truncateNewsText(`${'a'.repeat(277)}🚀bbb tail`);
    expect(fits).toBe(`${'a'.repeat(277)}🚀…`);
    expect(fits.length).toBe(280);
  });

  it('para todas las longitudes: nunca pasa de 280, siempre termina en … si recorta y no parte pares', () => {
    const unit = 'word 🚀 más-texto, ';
    for (let length = 0; length < 700; length++) {
      let text = unit.repeat(40).slice(0, length);
      if (/[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1); // sin sustitutos partidos de entrada
      const out = truncateNewsText(text);
      expect(out.length, `longitud ${length}`).toBeLessThanOrEqual(280);
      expect(hasLoneSurrogate(out), `longitud ${length}`).toBe(false);
      if (length > 280) expect(out.endsWith('…'), `longitud ${length}`).toBe(true);
      else expect(out).toBe(text);
    }
  });

  it('un texto que solo son separadores se queda en la elipsis, sin lanzar', () => {
    expect(truncateNewsText(','.repeat(400))).toBe('…');
  });
});

describe('stripSourceSuffix', () => {
  it('quita " - Medio" y " | Medio" solo si coincide con el medio, sin distinguir mayúsculas', () => {
    expect(stripSourceSuffix('Titular - Reuters', 'Reuters')).toBe('Titular');
    expect(stripSourceSuffix('Titular | Reuters', 'Reuters')).toBe('Titular');
    expect(stripSourceSuffix('Titular - REUTERS', 'Reuters')).toBe('Titular');
    expect(stripSourceSuffix('Titular - reuters', 'REUTERS')).toBe('Titular');
    expect(stripSourceSuffix('Titular – Reuters', 'Reuters')).toBe('Titular');
    expect(stripSourceSuffix('Titular — Reuters', 'Reuters')).toBe('Titular');
  });

  it('no toca el titular si el sufijo no coincide con el medio', () => {
    expect(stripSourceSuffix('Titular - Reuters', 'Example Wire')).toBe('Titular - Reuters');
    expect(stripSourceSuffix('Titular - Reuters Breakingviews', 'Reuters')).toBe(
      'Titular - Reuters Breakingviews',
    );
    expect(stripSourceSuffix('Titular - Reuters y más', 'Reuters')).toBe('Titular - Reuters y más');
    expect(stripSourceSuffix('Titular-Reuters', 'Reuters')).toBe('Titular-Reuters');
    expect(stripSourceSuffix('Titular Reuters', 'Reuters')).toBe('Titular Reuters');
    expect(stripSourceSuffix('Reuters - Titular', 'Reuters')).toBe('Reuters - Titular');
  });

  it('solo quita el sufijo final, una vez, y nunca deja el titular vacío', () => {
    expect(stripSourceSuffix('A - Reuters - Reuters', 'Reuters')).toBe('A - Reuters');
    expect(stripSourceSuffix('- Reuters', 'Reuters')).toBe('- Reuters');
    expect(stripSourceSuffix(' - Reuters', 'Reuters')).toBe(' - Reuters');
    expect(stripSourceSuffix('Titular', '')).toBe('Titular');
  });
});

describe('cleanNewsSummary', () => {
  const headline = 'Initech posts wider quarterly loss, shares slide';

  it('limpia el resumen y lo conserva si aporta algo', () => {
    expect(
      cleanNewsSummary(
        '<p dir="ltr">Initech said the loss was <b>$1.2 billion</b>.</p>',
        headline,
        'Reuters',
      ),
    ).toBe('Initech said the loss was $1.2 billion.');
  });

  it('null si queda vacío', () => {
    for (const summary of ['', '   ', '<p></p>', '&nbsp;', '<script>x</script>', '\u200b', '...']) {
      expect(cleanNewsSummary(summary, headline, 'Reuters'), summary).toBeNull();
    }
  });

  it('null si solo repite el titular (sin mayúsculas, puntuación ni espacios)', () => {
    for (const summary of [
      headline,
      headline.toUpperCase(),
      `${headline}.`,
      'Initech posts wider quarterly loss; shares slide!',
      '  initech   posts wider quarterly loss shares slide ',
      `<p>${headline}</p>`,
      `"${headline}"`,
    ]) {
      expect(cleanNewsSummary(summary, headline, 'Reuters'), summary).toBeNull();
    }
  });

  it('null si es el titular con el nombre del medio (con o sin separador)', () => {
    for (const summary of [
      `${headline} - Reuters`,
      `${headline} | Reuters`,
      `${headline} Reuters`,
      `${headline} (Reuters)`,
      `${headline} - reuters`,
    ]) {
      expect(cleanNewsSummary(summary, headline, 'Reuters'), summary).toBeNull();
    }
  });

  it('null si es un recorte del titular', () => {
    for (const summary of [
      'Initech posts wider quarterly loss',
      'Initech posts wider quarterly…',
      'Initech posts wider quarterly loss, shares slide...',
      'posts wider quarterly loss',
      'Initech',
    ]) {
      expect(cleanNewsSummary(summary, headline, 'Reuters'), summary).toBeNull();
    }
  });

  it('null si solo es el nombre del medio', () => {
    expect(cleanNewsSummary('Reuters', headline, 'Reuters')).toBeNull();
    expect(cleanNewsSummary('REUTERS.', headline, 'Reuters')).toBeNull();
  });

  it('conserva el resumen que empieza igual que el titular pero añade información', () => {
    const summary = `${headline}. The company said it would cut 400 jobs.`;
    expect(cleanNewsSummary(summary, headline, 'Reuters')).toBe(summary);
    expect(cleanNewsSummary('Initech said losses widened.', headline, 'Example Wire')).toBe(
      'Initech said losses widened.',
    );
  });

  it('recorta a 280 caracteres como máximo, con la elipsis', () => {
    const long = `Initech said ${'the quarterly loss widened, '.repeat(60)}`.trim();
    const summary = cleanNewsSummary(long, headline, 'Reuters');
    expect(summary).not.toBeNull();
    expect((summary ?? '').length).toBeLessThanOrEqual(280);
    expect(summary).toMatch(/\S…$/);
    expect(long.startsWith((summary ?? '').slice(0, -1))).toBe(true);
  });

  it('compara con el texto ya limpio: las entidades no esconden un duplicado', () => {
    expect(
      cleanNewsSummary('AT&amp;T posts a loss', 'AT&T posts a loss', 'Example Wire'),
    ).toBeNull();
  });
});

describe('mapNewsArticle', () => {
  it('convierte una noticia con la forma de la respuesta real', () => {
    expect(mapNewsArticle(raw(), NOW_MS)).toEqual({
      providerId: 143_210_012,
      headline: 'Globex Logistics trims delivery times',
      summary: 'Delivery times fell for a third straight month.',
      source: 'Example Wire',
      url: 'https://news.example.com/markets/globex',
      publishedAt: new Date((NOW_S - 600) * 1000),
    });
  });

  it('no deja pasar campos de más (ni la imagen ni la categoría)', () => {
    const article = mapNewsArticle(raw({ image: 'https://img.example.com/x.png' }), NOW_MS);
    expect(Object.keys(article ?? {}).sort()).toEqual([
      'headline',
      'providerId',
      'publishedAt',
      'source',
      'summary',
      'url',
    ]);
  });

  it('ignora la categoría que trae la noticia', () => {
    for (const category of ['business', 'top news', 'company', 'general', 'otra cosa', undefined]) {
      expect(mapNewsArticle(raw({ category }), NOW_MS)?.providerId).toBe(143_210_012);
    }
  });

  it('el titular se limpia y pierde el sufijo del medio; el resumen que repite el titular es null', () => {
    const article = mapNewsArticle(
      raw({
        headline: 'Initech posts &amp; <b>reports</b> loss - Reuters',
        source: 'Reuters',
        summary: 'Initech posts & reports loss',
      }),
      NOW_MS,
    );
    expect(article?.headline).toBe('Initech posts & reports loss');
    expect(article?.summary).toBeNull();
    expect(article?.source).toBe('Reuters');
  });

  it('el titular conserva el sufijo si no coincide con el medio', () => {
    expect(
      mapNewsArticle(raw({ headline: 'Initech falls - Reuters', source: 'Example Wire' }), NOW_MS)
        ?.headline,
    ).toBe('Initech falls - Reuters');
  });

  it('un resumen que no es texto es null', () => {
    for (const summary of [undefined, null, 5, {}, []]) {
      expect(mapNewsArticle(raw({ summary }), NOW_MS)?.summary).toBeNull();
    }
  });

  describe('ID', () => {
    it.each([
      [1, 1],
      [143_210_012, 143_210_012],
      [2_147_483_647, 2_147_483_647],
      ['123', 123],
      ['2147483647', 2_147_483_647],
    ])('%j es válido', (id, expected) => {
      expect(mapNewsArticle(raw({ id }), NOW_MS)?.providerId).toBe(expected);
    });

    it.each([
      undefined,
      null,
      0,
      -1,
      -143_210_012,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      2_147_483_648,
      2 ** 53,
      '',
      'abc',
      '0',
      '012',
      '-5',
      '1.5',
      '2147483648',
      '12345678901',
      ' 12 ',
      [],
      {},
      true,
    ])('%j se descarta', (id) => {
      expect(mapNewsArticle(raw({ id }), NOW_MS)).toBeUndefined();
    });

    it('sin id se descarta', () => {
      const withoutId = raw();
      delete withoutId.id;
      expect(mapNewsArticle(withoutId, NOW_MS)).toBeUndefined();
    });
  });

  describe('titular', () => {
    it.each([
      undefined,
      null,
      5,
      '',
      '   ',
      '<p></p>',
      '&nbsp;',
      '<script>x</script>',
      '\u200b\u202e',
      '&#0;',
    ])('%j se descarta', (headline) => {
      expect(mapNewsArticle(raw({ headline }), NOW_MS)).toBeUndefined();
    });
  });

  describe('URL', () => {
    it.each([
      ['https://news.example.com/a?b=1#c', 'https://news.example.com/a?b=1#c'],
      ['http://news.example.com/a', 'http://news.example.com/a'],
      ['https://Example.COM', 'https://example.com/'],
      ['  https://news.example.com/a  ', 'https://news.example.com/a'],
      ['https://news.example.com/a b', 'https://news.example.com/a%20b'],
      ['https://finnhub.io/api/news?id=1a2b3c', 'https://finnhub.io/api/news?id=1a2b3c'],
    ])('%j es válida y queda normalizada', (url, expected) => {
      expect(mapNewsArticle(raw({ url }), NOW_MS)?.url).toBe(expected);
    });

    it.each([
      undefined,
      null,
      5,
      '',
      '   ',
      'not a url',
      '/relative/path',
      '//news.example.com/a',
      'news.example.com/a',
      'ftp://news.example.com/a',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,<b>x</b>',
      'mailto:a@example.com',
      'https://',
      'http://',
      'https://user:pass@news.example.com/a',
      'https://user@news.example.com/a',
      'https://:pass@news.example.com/a',
      'http://admin:@news.example.com/a',
    ])('%j se descarta', (url) => {
      expect(mapNewsArticle(raw({ url }), NOW_MS)).toBeUndefined();
    });
  });

  describe('fecha', () => {
    it('datetime son segundos Unix', () => {
      expect(mapNewsArticle(raw({ datetime: 1_796_637_000 }), NOW_MS)?.publishedAt).toEqual(
        new Date('2026-12-07T09:50:00Z'),
      );
      expect(mapNewsArticle(raw({ datetime: '1796637000' }), NOW_MS)?.publishedAt).toEqual(
        new Date('2026-12-07T09:50:00Z'),
      );
    });

    it('acepta desde el 1 de enero de 2000 hasta un día después del reloj del cliente', () => {
      const day = 86_400;
      expect(mapNewsArticle(raw({ datetime: 946_684_800 }), NOW_MS)).toBeDefined();
      expect(mapNewsArticle(raw({ datetime: NOW_S }), NOW_MS)).toBeDefined();
      expect(mapNewsArticle(raw({ datetime: NOW_S + day }), NOW_MS)).toBeDefined();
    });

    it.each([
      ['no hay', undefined],
      ['null', null],
      ['texto', 'ayer'],
      ['vacío', ''],
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['-Infinity', Number.NEGATIVE_INFINITY],
      ['cero', 0],
      ['negativo', -1],
      ['31 de diciembre de 1999', 946_684_799],
      ['1990', 631_152_000],
      ['un día y un segundo en el futuro', NOW_S + 86_401],
      ['un año en el futuro', NOW_S + 365 * 86_400],
      ['milisegundos en vez de segundos', NOW_MS],
      ['fuera del rango de Date', 1e300],
    ])('se descarta: %s', (_name, datetime) => {
      expect(mapNewsArticle(raw({ datetime }), NOW_MS)).toBeUndefined();
    });

    it('"en el futuro" depende del reloj que se pasa', () => {
      const tomorrow = NOW_S + 86_400 + 60;
      expect(mapNewsArticle(raw({ datetime: tomorrow }), NOW_MS)).toBeUndefined();
      expect(mapNewsArticle(raw({ datetime: tomorrow }), NOW_MS + 3_600_000)).toBeDefined();
    });
  });

  describe('medio', () => {
    it('si falta o queda vacío, usa el host de la URL sin www.', () => {
      for (const source of ['', '   ', undefined, null, 7, '<b></b>', '\u200b']) {
        expect(
          mapNewsArticle(raw({ source, url: 'https://www.example.org/markets/x' }), NOW_MS)?.source,
          String(source),
        ).toBe('example.org');
      }
      expect(
        mapNewsArticle(raw({ source: '', url: 'https://WWW.Example.COM/x' }), NOW_MS)?.source,
      ).toBe('example.com');
      expect(
        mapNewsArticle(raw({ source: '', url: 'http://markets.example.net:8080/x' }), NOW_MS)
          ?.source,
      ).toBe('markets.example.net');
      expect(
        mapNewsArticle(raw({ source: '', url: 'https://wwwx.example.net/x' }), NOW_MS)?.source,
      ).toBe('wwwx.example.net');
    });

    it('el medio se limpia como el resto de textos', () => {
      expect(mapNewsArticle(raw({ source: ' <b>Demo</b>&nbsp;Gazette ' }), NOW_MS)?.source).toBe(
        'Demo Gazette',
      );
    });

    it('con el medio sacado del host, también se quita su sufijo del titular', () => {
      const article = mapNewsArticle(
        raw({ source: '', headline: 'Titular - example.org', url: 'https://www.example.org/x' }),
        NOW_MS,
      );
      expect(article?.headline).toBe('Titular');
    });
  });
});

describe('mapNewsArticles', () => {
  const at = (offset: number, id: number, extra: Record<string, unknown> = {}) =>
    raw({ id, datetime: NOW_S + offset, headline: `Titular ${id}`, ...extra });

  it('ordena de la más reciente a la más antigua y, a igualdad, con el ID mayor primero', () => {
    const articles = mapNewsArticles(
      [at(-300, 5), at(-100, 2), at(-100, 9), at(-100, 4), at(-900, 7), at(-200, 1)],
      NOW_MS,
    );
    expect(articles.map((a) => a.providerId)).toEqual([9, 4, 2, 1, 5, 7]);
  });

  it('con IDs repetidos conserva el primero', () => {
    const articles = mapNewsArticles(
      [at(-100, 3, { headline: 'Primero' }), at(-50, 3, { headline: 'Segundo' }), at(-200, 4)],
      NOW_MS,
    );
    expect(articles.map((a) => [a.providerId, a.headline])).toEqual([
      [3, 'Primero'],
      [4, 'Titular 4'],
    ]);
  });

  it('el primero que se conserva es el primero VÁLIDO', () => {
    const articles = mapNewsArticles(
      [at(-100, 3, { headline: '' }), at(-50, 3, { headline: 'Válido' })],
      NOW_MS,
    );
    expect(articles.map((a) => a.headline)).toEqual(['Válido']);
  });

  it('descarta las inválidas sin lanzar, incluidas las filas que no son objetos', () => {
    const rows: unknown[] = [
      null,
      undefined,
      5,
      'texto',
      [],
      at(-1, 0),
      at(-1, 10, { url: 'javascript:alert(1)' }),
      at(-1, 11, { headline: '<p></p>' }),
      at(-1, 12, { datetime: 5 }),
      at(-1, 13),
    ];
    expect(() => mapNewsArticles(rows, NOW_MS)).not.toThrow();
    expect(mapNewsArticles(rows, NOW_MS).map((a) => a.providerId)).toEqual([13]);
  });

  it('una lista vacía da []; no modifica la entrada', () => {
    expect(mapNewsArticles([], NOW_MS)).toEqual([]);
    const rows = [at(-300, 5), at(-100, 2)];
    const copy = structuredClone(rows);
    mapNewsArticles(rows, NOW_MS);
    expect(rows).toEqual(copy);
  });
});

// ---------------------------------------------------------------------------------------------
// UTF-8 leído como Latin-1 (mojibake)
// ---------------------------------------------------------------------------------------------

/** Los bytes tal como los lee Latin-1: cada byte es un carácter (0x80-0x9F salen como controles C1). */
function latin1(bytes: number[]): string {
  return Buffer.from(bytes).toString('latin1');
}

/** El texto correcto, codificado en UTF-8 y leído como Latin-1: cómo lo entrega Finnhub mal. */
function garble(text: string): string {
  return Buffer.from(text, 'utf8').toString('latin1');
}

describe('repairMojibake y cleanNewsText: UTF-8 leído como Latin-1', () => {
  const NBSP = '\u00a0';

  it('las secuencias vistas en Finnhub', () => {
    const seen: [number[], string][] = [
      [[0xe2, 0x80, 0x99], '’'],
      [[0xe2, 0x80, 0x93], '–'],
      [[0xe2, 0x80, 0x9c], '“'],
      [[0xe2, 0x80, 0x9d], '”'],
      [[0xc2, 0xa0], NBSP],
    ];
    for (const [bytes, expected] of seen) {
      const garbled = latin1(bytes);
      expect(garbled.length, bytes.join()).toBe(bytes.length);
      expect(repairMojibake(garbled), bytes.join()).toBe(expected);
    }
    // Los controles C1 están ahí de verdad: es lo que quitaría la limpieza sin reparar.
    expect(garble('’')).toBe('â\u0080\u0099');
  });

  it('dentro de una frase: antes salía «Japanâs Nikkei»', () => {
    const text = `Japan${garble('’')}s Nikkei closes ${garble('“')}higher${garble('”')} ${garble('–')} again`;
    expect(repairMojibake(text)).toBe('Japan’s Nikkei closes “higher” – again');
    expect(cleanNewsText(text)).toBe('Japan’s Nikkei closes “higher” – again');
  });

  it('el espacio duro reparado se colapsa como cualquier otro', () => {
    expect(cleanNewsText(`a${latin1([0xc2, 0xa0])}b`)).toBe('a b');
    expect(cleanNewsText(`a ${latin1([0xc2, 0xa0])} ${latin1([0xc2, 0xa0])}b `)).toBe('a b');
    expect(cleanNewsText(latin1([0xc2, 0xa0]))).toBe('');
  });

  it('caracteres de 2, 3 y 4 bytes, acentos y emoji', () => {
    for (const text of [
      'Café Zürich Ñandú Œuvre', // Œ (U+0152): 2 bytes
      'price €5 … “x” – y — z ™',
      'rocket 🚀 and 💹',
      '日本語のテキスト',
      'Ångström çà ìò',
    ]) {
      expect(repairMojibake(garble(text)), text).toBe(text);
      expect(cleanNewsText(garble(text)), text).toBe(text);
    }
    expect(repairMojibake(latin1([0xf0, 0x9f, 0x9a, 0x80]))).toBe('🚀');
  });

  it('los extremos válidos de UTF-8 se reparan', () => {
    const valid: [number[], number][] = [
      [[0xc2, 0x80], 0x80],
      [[0xdf, 0x9f], 0x7df],
      [[0xe0, 0xa0, 0x80], 0x800],
      [[0xed, 0x9f, 0xbf], 0xd7ff],
      [[0xee, 0x80, 0x80], 0xe000],
      [[0xf0, 0x90, 0x80, 0x80], 0x10000],
      [[0xf4, 0x8f, 0xbf, 0xbf], 0x10ffff],
    ];
    for (const [bytes, codePoint] of valid) {
      expect(repairMojibake(latin1(bytes)), bytes.join()).toBe(String.fromCodePoint(codePoint));
    }
  });

  it('no repara el UTF-8 inválido: sobrelargo, sustitutos, fuera de rango, sueltos', () => {
    const invalid: number[][] = [
      [0xc0, 0x80], // `C0` y `C1` solo dan formas sobrelargas
      [0xc1, 0xbf],
      [0xe0, 0x80, 0x80], // sobrelargo de 3 bytes
      [0xe0, 0x9f, 0xbf],
      [0xed, 0xa0, 0x80], // sustituto alto
      [0xed, 0xbf, 0xbf], // sustituto bajo
      [0xf0, 0x80, 0x80, 0x80], // sobrelargo de 4 bytes
      [0xf0, 0x8f, 0xbf, 0xbf],
      [0xf4, 0x90, 0x80, 0x80], // por encima de U+10FFFF
      [0xf5, 0x80, 0x80, 0x80],
      [0xff, 0x80, 0x80],
      [0x80], // continuación suelta
      [0x80, 0x99],
      [0xe2, 0x41, 0x99], // continuación que no lo es
      [0xe2, 0x80, 0x41],
    ];
    for (const bytes of invalid) {
      const garbled = latin1(bytes);
      expect(repairMojibake(garbled), bytes.join()).toBe(garbled);
      expect(() => cleanNewsText(garbled), bytes.join()).not.toThrow();
    }
    // Un inicio interrumpido por otra secuencia buena: solo se repara la buena (`C2 80` es U+0080).
    expect(repairMojibake(latin1([0xe2, 0xc2, 0x80]))).toBe('â\u0080');
  });

  it('el texto correcto con acentos no cambia', () => {
    for (const text of [
      'café',
      'São Paulo',
      'SÃO PAULO',
      '«CAFÉ»',
      'CAFÉ»',
      'CAFÉ»«',
      'É»',
      'Zürich',
      'Düsseldorf',
      'Ångström',
      'Ñandú ÑANDÚ',
      'À la carte, Ça va, ÉCOLE',
      'naïve façade',
      'Œuvre',
      '’',
      'Japan’s Nikkei “higher” – again… €5 🚀',
      'Ã', // sola, al principio o al final
      'Â',
      'ÃÂ',
      'ÂÃ ÃÂ',
      'ça va Â',
      '¿Qué tal? ¡Hola!',
      '© 2026 – Example™',
      'plain ascii',
      '',
    ]) {
      expect(repairMojibake(text), text).toBe(text);
      expect(cleanNewsText(text), text).toBe(text);
    }
  });

  it('solo se repara si la secuencia tiene un control C1 o empieza por Â o Ã', () => {
    // `é` + `»` + `«` serían un UTF-8 válido (U+9AAB), pero no hay C1 ni Â/Ã: es texto.
    expect(repairMojibake('é»«')).toBe('é»«');
    // Por la misma razón se queda U+FFFD leído como Latin-1 (EF BF BD): indistinguible de texto.
    expect(repairMojibake(latin1([0xef, 0xbf, 0xbd]))).toBe('ï¿½');
    // Con un C1 en medio ya no hay duda.
    expect(repairMojibake(`é${latin1([0x85])}»`)).toBe(String.fromCodePoint(0x917b));
    // Empieza por Ã o Â: se repara aunque no haya ningún C1.
    expect(repairMojibake('Ã©')).toBe('é');
    expect(repairMojibake('Ãª')).toBe('ê');
    expect(repairMojibake('Â«')).toBe('«');
    expect(repairMojibake('Â°')).toBe('°');
    expect(repairMojibake('Ã¼')).toBe('ü');
  });

  it('una secuencia truncada al final o interrumpida se deja y la limpieza quita los controles', () => {
    const truncated = `abc${latin1([0xe2, 0x80])}`;
    expect(repairMojibake(truncated)).toBe(truncated);
    expect(cleanNewsText(truncated)).toBe('abcâ');
    const cut4 = `x${latin1([0xf0, 0x9f, 0x9a])}`;
    expect(repairMojibake(cut4)).toBe(cut4);
    expect(cleanNewsText(cut4)).toBe('xð');
    const interrupted = `${latin1([0xe2, 0x80])} x`;
    expect(repairMojibake(interrupted)).toBe(interrupted);
    expect(cleanNewsText(interrupted)).toBe('â x');
    expect(repairMojibake('Â')).toBe('Â');
  });

  it('el resto de la secuencia buena se repara aunque haya una truncada antes', () => {
    const truncated = latin1([0xe2, 0x80]);
    expect(repairMojibake(`${truncated}${garble('’')}${garble('“')}`)).toBe(`${truncated}’“`);
  });

  it('doble codificación: una sola pasada, sin bucle', () => {
    const once = garble('’');
    const twice = garble(once);
    expect(twice).not.toBe(once);
    // Solo se pierde el nivel de fuera: queda el texto codificado una vez.
    expect(repairMojibake(twice)).toBe(once);
    // La limpieza no repite la reparación: quedan `â` y los dos controles, que se quitan.
    expect(cleanNewsText(twice)).toBe('â');
    // Con acentos: `é` dos veces.
    expect(repairMojibake(garble(garble('café')))).toBe(garble('café'));
  });

  it('lo que sale de la reparación pasa por el resto de la limpieza', () => {
    // Caracteres de control, bidi y de ancho cero producidos por la reparación: se quitan.
    expect(cleanNewsText(`a${latin1([0xc2, 0x85])}b`)).toBe('ab'); // U+0085 (control C1)
    expect(cleanNewsText(`a${latin1([0xc2, 0x9f])}b`)).toBe('ab'); // U+009F
    expect(cleanNewsText(`a${garble('\u200e')}b${garble('\u202e')}c${garble('\u200b')}d`)).toBe(
      'abcd',
    );
    expect(cleanNewsText(`a${garble('\u2066')}b${garble('\u2060')}c${garble('\u00ad')}d`)).toBe(
      'abcd',
    );
    // El HTML camuflado tras reparar tampoco sobrevive: `&lt;` sigue siendo una entidad.
    expect(cleanNewsText(`<p>Japan${garble('’')}s</p><p>x</p>`)).toBe('Japan’s x');
    expect(cleanNewsText(`Q${garble('’')}s &amp; A`)).toBe('Q’s & A');
  });

  it('un carácter reparado no forma etiquetas ni entidades nuevas con el texto de alrededor', () => {
    // La reparación va antes que el HTML y las entidades; ningún carácter reparado es `<` ni `&`
    // (son ASCII y nunca se codifican en varios bytes).
    expect(cleanNewsText('a&' + garble('’') + 'amp;')).toBe('a&’amp;');
    expect(cleanNewsText('a<' + garble('’') + '>b')).toBe('a<’>b');
  });

  it('la comparación titular/resumen funciona tras reparar', () => {
    const headline = 'Japan’s Nikkei falls as yen climbs';
    expect(cleanNewsSummary(garble(headline), headline, 'Demo Gazette')).toBeNull();
    expect(
      cleanNewsSummary(`${garble(headline)} - Demo Gazette`, headline, 'Demo Gazette'),
    ).toBeNull();
    expect(cleanNewsSummary(`${garble(headline)}. Traders cited weaker data.`, headline, 'x')).toBe(
      `${headline}. Traders cited weaker data.`,
    );
  });

  describe('en la noticia (titular, resumen y medio)', () => {
    it('repara los tres campos', () => {
      const article = mapNewsArticle(
        raw({
          headline: `Tokyo ${garble('–')} Japan${garble('’')}s Nikkei${latin1([0xc2, 0xa0])}rises`,
          summary: garble('“Stocks rallied,” said an analyst at Zürich Capital.'),
          source: garble('Café Wire'),
        }),
        NOW_MS,
      );
      expect(article).toMatchObject({
        headline: 'Tokyo – Japan’s Nikkei rises',
        summary: '“Stocks rallied,” said an analyst at Zürich Capital.',
        source: 'Café Wire',
      });
    });

    it('el titular y el resumen que solo difieren en la codificación son el mismo texto', () => {
      const article = mapNewsArticle(
        raw({
          headline: 'Japan’s Nikkei falls as yen climbs',
          summary: garble('Japan’s Nikkei falls as yen climbs'),
          source: 'Example Wire',
        }),
        NOW_MS,
      );
      expect(article?.summary).toBeNull();
      const inverse = mapNewsArticle(
        raw({
          headline: garble('Japan’s Nikkei falls as yen climbs'),
          summary: 'Japan’s Nikkei falls as yen climbs',
          source: 'Example Wire',
        }),
        NOW_MS,
      );
      expect(inverse?.headline).toBe('Japan’s Nikkei falls as yen climbs');
      expect(inverse?.summary).toBeNull();
    });

    it('el sufijo del medio se quita aunque el medio llegue mal codificado', () => {
      const article = mapNewsArticle(
        raw({
          headline: `Fed holds rates - ${garble('Zürich Wire')}`,
          source: garble('Zürich Wire'),
          summary: '',
        }),
        NOW_MS,
      );
      expect(article).toMatchObject({ headline: 'Fed holds rates', source: 'Zürich Wire' });
    });

    it('el texto ya correcto no cambia', () => {
      const article = mapNewsArticle(
        raw({
          headline: 'Zürich bank opens São Paulo office',
          summary: '«CAFÉ» chain expands; Japan’s demand rises.',
          source: 'Café Wire',
        }),
        NOW_MS,
      );
      expect(article).toMatchObject({
        headline: 'Zürich bank opens São Paulo office',
        summary: '«CAFÉ» chain expands; Japan’s demand rises.',
        source: 'Café Wire',
      });
    });
  });

  describe('entradas hostiles de 100 000 caracteres (tiempo lineal)', () => {
    const SIZE = 100_000;
    const apostrophe = garble('’');
    const hostile: [string, string][] = [
      ['Ã repetido', 'Ã'.repeat(SIZE)],
      ['Â repetido', 'Â'.repeat(SIZE)],
      ['inicio de secuencia sin continuación', 'â'.repeat(SIZE)],
      ['secuencias truncadas de tres bytes', 'â\u0080'.repeat(SIZE / 2)],
      ['secuencias truncadas de cuatro bytes', 'ð\u009f\u009a'.repeat(Math.floor(SIZE / 3))],
      ['secuencias completas de tres bytes', apostrophe.repeat(Math.floor(SIZE / 3))],
      ['secuencias completas de dos bytes', 'Â\u00a0'.repeat(SIZE / 2)],
      ['emoji de cuatro bytes', garble('🚀').repeat(SIZE / 4)],
      ['un inicio seguido de muchas continuaciones', `Ã${'\u0080'.repeat(SIZE)}`],
      ['continuaciones sueltas', '\u0099'.repeat(SIZE)],
      ['secuencias que no son UTF-8 válido', 'à\u0080\u0080'.repeat(Math.floor(SIZE / 3))],
      ['inicios y continuaciones alternados', 'â\u0080â\u0080\u0099'.repeat(SIZE / 5)],
      ['doble codificación', garble(apostrophe).repeat(SIZE / 6)],
    ];

    it.each(hostile)('%s', (_name, input) => {
      const started = performance.now();
      const repaired = repairMojibake(input);
      const cleaned = cleanNewsText(input);
      const elapsed = performance.now() - started;
      expect(typeof repaired).toBe('string');
      expect(typeof cleaned).toBe('string');
      expect(elapsed).toBeLessThan(250);
    });

    it('el resultado de las más delicadas es el esperado', () => {
      expect(repairMojibake(apostrophe.repeat(1000))).toBe('’'.repeat(1000));
      expect(cleanNewsText(apostrophe.repeat(1000))).toBe('’'.repeat(1000));
      expect(repairMojibake(garble('🚀').repeat(1000))).toBe('🚀'.repeat(1000));
      expect(repairMojibake('Ã'.repeat(1000))).toBe('Ã'.repeat(1000));
      expect(cleanNewsText('â\u0080'.repeat(1000))).toBe('â'.repeat(1000));
      expect(cleanNewsText(`Ã${'\u0080'.repeat(1000)}`)).toBe('À'); // C3 80, y el resto son controles
    });
  });
});
