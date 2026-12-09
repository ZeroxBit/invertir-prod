import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { DUPLICATE_NAME_TEXT, LIMIT_TEXT, describeSavedError } from './errors';

describe('describeSavedError', () => {
  it('un 409 al guardar es el nombre repetido', () => {
    expect(describeSavedError(new ApiError(409), 'save')).toBe(DUPLICATE_NAME_TEXT);
    expect(describeSavedError(new ApiError(409), 'rename')).toBe(DUPLICATE_NAME_TEXT);
  });

  it('un 409 es siempre el nombre repetido, diga lo que diga el mensaje', () => {
    expect(
      describeSavedError(
        new ApiError(409, { statusCode: 409, message: 'Has llegado al máximo de 20 filtros' }),
        'save',
      ),
    ).toBe(DUPLICATE_NAME_TEXT);
  });

  it('un 422 al guardar es el tope de filtros, sin mirar el mensaje', () => {
    expect(describeSavedError(new ApiError(422), 'save')).toBe(LIMIT_TEXT);
    expect(
      describeSavedError(new ApiError(422, { statusCode: 422, message: 'Otro texto' }), 'save'),
    ).toBe(LIMIT_TEXT);
    expect(LIMIT_TEXT).toBe(
      'Ya tienes 20 filtros guardados, el máximo. Borra alguno para guardar otro.',
    );
  });

  it('un 422 que no es al guardar no se presenta como el tope', () => {
    expect(describeSavedError(new ApiError(422), 'rename')).toBe(
      'No se pudo cambiar el nombre. Inténtalo de nuevo.',
    );
  });

  it('un 400 enseña el mensaje de la API y, sin él, el genérico', () => {
    expect(
      describeSavedError(
        new ApiError(400, { statusCode: 400, message: 'Nombre demasiado largo' }),
        'save',
      ),
    ).toBe('Nombre demasiado largo');
    expect(describeSavedError(new ApiError(400), 'save')).toBe(
      'No se pudo guardar el filtro. Inténtalo de nuevo.',
    );
  });

  it('un 404 al renombrar o borrar dice que el filtro ya no existe', () => {
    expect(describeSavedError(new ApiError(404), 'delete')).toBe('Ese filtro ya no existe.');
    expect(describeSavedError(new ApiError(404), 'rename')).toBe('Ese filtro ya no existe.');
  });

  it('la red caída o cualquier otro error da el mensaje de la acción', () => {
    const network = new ApiError(0, null, { kind: 'network' });
    expect(describeSavedError(network, 'save')).toBe(
      'No se pudo guardar el filtro. Inténtalo de nuevo.',
    );
    expect(describeSavedError(network, 'rename')).toBe(
      'No se pudo cambiar el nombre. Inténtalo de nuevo.',
    );
    expect(describeSavedError(new Error('x'), 'delete')).toBe(
      'No se pudo borrar el filtro. Inténtalo de nuevo.',
    );
    expect(describeSavedError(network, 'load')).toBe(
      'No se pudieron cargar tus filtros guardados.',
    );
  });
});
