import { describe, expect, it } from 'vitest';

import { parseRedisUrl } from './redis-options';

describe('parseRedisUrl', () => {
  it('lee host y puerto', () => {
    expect(parseRedisUrl('redis://localhost:6390')).toEqual({ host: 'localhost', port: 6390 });
  });

  it('usa el puerto 6379 por defecto', () => {
    expect(parseRedisUrl('redis://redis.local')).toEqual({ host: 'redis.local', port: 6379 });
  });

  it('lee el índice de la base de datos', () => {
    expect(parseRedisUrl('redis://localhost:6390/1')).toEqual({
      host: 'localhost',
      port: 6390,
      db: 1,
    });
    expect(parseRedisUrl('redis://localhost:6390/0').db).toBe(0);
  });

  it('lee usuario y contraseña (decodificados)', () => {
    expect(parseRedisUrl('redis://app:p%40ss@localhost:6390/2')).toEqual({
      host: 'localhost',
      port: 6390,
      username: 'app',
      password: 'p@ss',
      db: 2,
    });
  });

  it('rediss:// activa TLS', () => {
    expect(parseRedisUrl('rediss://localhost:6390').tls).toEqual({});
  });

  it('rechaza lo que no es una URL de Redis sin repetir su contenido', () => {
    expect(() => parseRedisUrl('http://localhost')).toThrow('redis://');
    expect(() => parseRedisUrl('no-es-url')).toThrow('no es una URL válida');
    expect(() => parseRedisUrl('redis://localhost/abc')).toThrow('índice');
    expect(() => parseRedisUrl('redis://localhost/-1')).toThrow('índice');
  });
});
