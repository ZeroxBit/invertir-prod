import { describe, expect, it } from 'vitest';

import { describeError, redactUrl } from './redact';

describe('redactUrl', () => {
  it('quita usuario, contraseña y query', () => {
    expect(redactUrl('redis://usuario:secreto@localhost:6390/2?token=abc')).toBe(
      'redis://localhost:6390/2',
    );
  });

  it('deja una URL sin credenciales ni ruta tal cual', () => {
    expect(redactUrl('redis://localhost:6390')).toBe('redis://localhost:6390');
  });

  it('no escribe un texto que no es una URL (podría contener una clave)', () => {
    expect(redactUrl('clave-secreta')).toBe('(url inválida)');
  });
});

describe('describeError', () => {
  it('devuelve el mensaje de un Error y el texto de cualquier otra cosa', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
    expect(describeError('texto')).toBe('texto');
  });

  it('usa el código de los errores de red con el mensaje vacío (ECONNREFUSED)', () => {
    const refused = Object.assign(new AggregateError([new Error('x')], ''), {
      code: 'ECONNREFUSED',
    });

    expect(describeError(refused)).toBe('ECONNREFUSED');
  });

  it('en un AggregateError sin código usa el primer error que contiene', () => {
    expect(
      describeError(new AggregateError([new Error('primero'), new Error('segundo')], '')),
    ).toBe('primero');
  });

  it('con un error sin mensaje ni código usa su nombre', () => {
    expect(describeError(new TypeError(''))).toBe('TypeError');
  });
});
