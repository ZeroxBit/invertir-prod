import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/api';
import { describeAlertError } from './errors';

describe('describeAlertError', () => {
  it('usa el mensaje en español que trae la API (400 y 409)', () => {
    const error = new ApiError(409, { statusCode: 409, message: 'Ya tienes 50 alertas.' });

    expect(describeAlertError(error)).toBe('Ya tienes 50 alertas.');
  });

  it('une la lista de mensajes de una validación', () => {
    const error = new ApiError(400, {
      statusCode: 400,
      message: ['Umbral no válido', 'Falta el símbolo'],
    });

    expect(describeAlertError(error)).toBe('Umbral no válido. Falta el símbolo');
  });

  it('explica los fallos de red y de tiempo', () => {
    expect(describeAlertError(new ApiError(0, null, { kind: 'network' }))).toContain(
      'No se pudo conectar',
    );
    expect(describeAlertError(new ApiError(0, null, { kind: 'timeout' }))).toContain(
      'tardó demasiado',
    );
  });

  it('un 500 sin cuerpo o un error cualquiera usa el texto de reserva', () => {
    expect(describeAlertError(new ApiError(500, null), 'Reserva')).toBe('Reserva');
    expect(describeAlertError(new Error('boom'))).toBe(
      'No se pudo completar la acción. Inténtalo de nuevo.',
    );
  });
});
