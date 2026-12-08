import { describe, expect, it } from 'vitest';

import { readNote } from './note';

describe('readNote', () => {
  it('ausente es undefined y no es un error', () => {
    const errors: string[] = [];
    expect(readNote(undefined, 10, errors)).toBeUndefined();
    expect(errors).toEqual([]);
  });

  it('recorta los espacios', () => {
    expect(readNote('  hola  ', 10, [])).toBe('hola');
  });

  it('vacío o solo espacios es null', () => {
    expect(readNote('', 10, [])).toBeNull();
    expect(readNote('   \n\t ', 10, [])).toBeNull();
  });

  it('admite justo el máximo, contado ya recortado', () => {
    const errors: string[] = [];
    expect(readNote(`  ${'x'.repeat(10)}  `, 10, errors)).toBe('x'.repeat(10));
    expect(errors).toEqual([]);
  });

  it('un caracter de más es un error', () => {
    const errors: string[] = [];
    expect(readNote('x'.repeat(11), 10, errors)).toBeUndefined();
    expect(errors).toEqual(['note admite como máximo 10 caracteres']);
  });

  it('lo que no es un texto es un error (null incluido: la nota se borra con "" o con null en PATCH, no aquí)', () => {
    for (const value of [1, null, true, {}, []]) {
      const errors: string[] = [];
      expect(readNote(value, 10, errors)).toBeUndefined();
      expect(errors).toEqual(['note debe ser un texto']);
    }
  });
});
