// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Highlight, findMatch } from './highlight';

afterEach(cleanup);

describe('findMatch', () => {
  it('encuentra la primera coincidencia sin distinguir mayúsculas', () => {
    expect(findMatch('Apple Inc.', 'APP')).toEqual({ start: 0, end: 3 });
    expect(findMatch('Microsoft Corporation', 'corp')).toEqual({ start: 10, end: 14 });
  });

  it('no distingue acentos en ninguno de los dos lados', () => {
    expect(findMatch('Compañía de Teléfonos', 'compania')).toEqual({ start: 0, end: 8 });
    expect(findMatch('Telefonos', 'teléf')).toEqual({ start: 0, end: 5 });
  });

  it('devuelve el rango del texto original aunque plegar cambie la longitud', () => {
    // `é` escrita como `e` + acento combinante (dos unidades): el rango incluye el acento.
    const decomposed = 'Cafe\u0301 Central';
    expect(findMatch(decomposed, 'cafe')).toEqual({ start: 0, end: 5 });
    expect(findMatch(decomposed, 'central')).toEqual({ start: 6, end: 13 });
  });

  it('ignora los espacios de los extremos de la consulta', () => {
    expect(findMatch('Apple Inc.', '  apple ')).toEqual({ start: 0, end: 5 });
  });

  it('admite caracteres propios de los símbolos', () => {
    expect(findMatch('EUR/USD', 'r/u')).toEqual({ start: 2, end: 5 });
    expect(findMatch('BRK.B', '.b')).toEqual({ start: 3, end: 5 });
  });

  it('devuelve null sin coincidencia o con la consulta vacía', () => {
    expect(findMatch('Apple Inc.', 'zzz')).toBeNull();
    expect(findMatch('Apple Inc.', '')).toBeNull();
    expect(findMatch('Apple Inc.', '   ')).toBeNull();
    expect(findMatch('', 'a')).toBeNull();
  });
});

describe('Highlight', () => {
  it('envuelve la parte que coincide en un <mark> y deja el resto igual', () => {
    const { container } = render(<Highlight text="Apple Inc." query="ple" />);

    const marks = container.querySelectorAll('mark');
    expect(marks).toHaveLength(1);
    expect(marks[0]?.textContent).toBe('ple');
    expect(container.textContent).toBe('Apple Inc.');
  });

  it('respeta las mayúsculas del texto original en lo resaltado', () => {
    const { container } = render(<Highlight text="AAPL" query="aap" />);

    expect(container.querySelector('mark')?.textContent).toBe('AAP');
  });

  it('no añade marcas si no hay coincidencia', () => {
    const { container } = render(<Highlight text="Apple Inc." query="zzz" />);

    expect(container.querySelector('mark')).toBeNull();
    expect(container.textContent).toBe('Apple Inc.');
  });
});
