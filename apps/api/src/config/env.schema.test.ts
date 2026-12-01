import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { validateEnv } from './env.schema';

const DATABASE_URL = 'postgresql://invertir:invertir_dev@localhost:5442/invertir?schema=public';

describe('validateEnv', () => {
  it('aplica los valores por defecto cuando solo está DATABASE_URL', () => {
    expect(validateEnv({ DATABASE_URL })).toEqual({
      NODE_ENV: 'development',
      DATABASE_URL,
      REDIS_URL: 'redis://localhost:6390',
      API_PORT: 3201,
      CORS_ORIGIN: 'http://localhost:3200',
    });
  });

  it('respeta REDIS_URL, con o sin índice de base de datos y con TLS', () => {
    expect(validateEnv({ DATABASE_URL, REDIS_URL: 'redis://localhost:6390/2' }).REDIS_URL).toBe(
      'redis://localhost:6390/2',
    );
    expect(
      validateEnv({ DATABASE_URL, REDIS_URL: 'rediss://usuario:clave@host:6380' }).REDIS_URL,
    ).toBe('rediss://usuario:clave@host:6380');
  });

  it('REDIS_URL vacía se trata como ausente y usa el valor por defecto', () => {
    expect(validateEnv({ DATABASE_URL, REDIS_URL: '' }).REDIS_URL).toBe('redis://localhost:6390');
  });

  it('rechaza una REDIS_URL que no es de Redis', () => {
    expect(() => validateEnv({ DATABASE_URL, REDIS_URL: 'http://localhost:6390' })).toThrowError(
      /REDIS_URL: debe ser una URL de Redis/,
    );
  });

  it('convierte API_PORT a número y respeta CORS_ORIGIN y NODE_ENV', () => {
    const env = validateEnv({
      DATABASE_URL,
      API_PORT: '4000',
      CORS_ORIGIN: 'https://invertir.example.com',
      NODE_ENV: 'production',
    });

    expect(env.API_PORT).toBe(4000);
    expect(env.CORS_ORIGIN).toBe('https://invertir.example.com');
    expect(env.NODE_ENV).toBe('production');
  });

  it('trata las variables vacías como ausentes', () => {
    expect(validateEnv({ DATABASE_URL, API_PORT: '', CORS_ORIGIN: '' })).toMatchObject({
      API_PORT: 3201,
      CORS_ORIGIN: 'http://localhost:3200',
    });
  });

  it('falla con un mensaje claro si falta DATABASE_URL', () => {
    expect(() => validateEnv({})).toThrowError(/DATABASE_URL: es obligatoria/);
    expect(() => validateEnv({ DATABASE_URL: '' })).toThrowError(/DATABASE_URL: es obligatoria/);
  });

  it('rechaza una DATABASE_URL que no es de PostgreSQL', () => {
    expect(() => validateEnv({ DATABASE_URL: 'mysql://localhost/db' })).toThrowError(
      /DATABASE_URL: debe ser una URL de PostgreSQL/,
    );
  });

  it.each(['abc', '0', '70000', '3.5'])('rechaza el API_PORT inválido %j', (port) => {
    expect(() => validateEnv({ DATABASE_URL, API_PORT: port })).toThrowError(/API_PORT/);
  });

  it('rechaza un CORS_ORIGIN que no es una URL', () => {
    expect(() => validateEnv({ DATABASE_URL, CORS_ORIGIN: 'no-es-una-url' })).toThrowError(
      /CORS_ORIGIN/,
    );
  });

  it('rechaza un NODE_ENV desconocido', () => {
    expect(() => validateEnv({ DATABASE_URL, NODE_ENV: 'staging' })).toThrowError(/NODE_ENV/);
  });

  it('lista todos los problemas a la vez', () => {
    expect(() => validateEnv({ API_PORT: 'abc' })).toThrowError(
      /DATABASE_URL: es obligatoria[\s\S]*API_PORT: debe ser un número/,
    );
  });

  it('la plantilla .env.example es una configuración válida de la API', () => {
    const template = readFileSync(
      resolve(__dirname, '..', '..', '..', '..', '.env.example'),
      'utf8',
    );
    const env: Record<string, string> = {};
    for (const line of template.split('\n')) {
      const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
      if (match) env[match[1] as string] = match[2] as string;
    }

    expect(validateEnv(env)).toMatchObject({
      REDIS_URL: 'redis://localhost:6390',
      API_PORT: 3201,
      CORS_ORIGIN: 'http://localhost:3200',
    });
  });
});
