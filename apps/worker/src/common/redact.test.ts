import { describe, expect, it } from 'vitest';

import { redactSecrets, redactUrl } from './redact';

describe('redactUrl', () => {
  it('quita usuario, contraseña y query', () => {
    expect(
      redactUrl('postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public'),
    ).toBe('postgresql://localhost:5442/invertir');
    expect(redactUrl('https://api.example.com/query?apikey=SECRETA')).toBe(
      'https://api.example.com/query',
    );
  });

  it('conserva el host y el puerto de una URL sin ruta', () => {
    expect(redactUrl('redis://:clave@localhost:6390')).toBe('redis://localhost:6390');
  });

  it('no filtra el texto original si no es una URL', () => {
    expect(redactUrl('no es una url con clave=1234')).toBe('(url inválida)');
  });
});

describe('redactSecrets', () => {
  it('oculta la contraseña de una URL dentro de un mensaje', () => {
    const text = "Can't reach postgresql://invertir:invertir_dev@localhost:5442/invertir";
    expect(redactSecrets(text)).toBe("Can't reach postgresql://***@localhost:5442/invertir");
  });

  it('oculta parámetros de clave', () => {
    expect(redactSecrets('GET /query?symbol=A&apikey=ABC123&x=1')).toBe(
      'GET /query?symbol=A&apikey=***&x=1',
    );
    expect(redactSecrets('token=xyz')).toBe('token=***');
  });

  it('no toca un texto sin secretos', () => {
    expect(redactSecrets('Fallo de red al pedir 3 cotizaciones')).toBe(
      'Fallo de red al pedir 3 cotizaciones',
    );
  });
});
