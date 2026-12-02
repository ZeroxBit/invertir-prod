import { describe, expect, it } from 'vitest';

import { TtlCache } from './ttl-cache';

function createCache(options: { ttlMs?: number; maxEntries?: number } = {}) {
  let time = 1_000_000;
  const cache = new TtlCache<string>({
    ttlMs: options.ttlMs ?? 60_000,
    maxEntries: options.maxEntries ?? 3,
    now: () => time,
  });
  return {
    cache,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe('TtlCache', () => {
  it('devuelve lo guardado y undefined si no hay nada', () => {
    const { cache } = createCache();

    expect(cache.get('a')).toBeUndefined();
    cache.set('a', 'uno');
    expect(cache.get('a')).toBe('uno');
  });

  it('una entrada vive el tiempo indicado y caduca justo al cumplirse', () => {
    const { cache, advance } = createCache({ ttlMs: 60_000 });
    cache.set('a', 'uno');

    advance(59_999);
    expect(cache.get('a')).toBe('uno');
    advance(1);
    expect(cache.get('a')).toBeUndefined();
  });

  it('una entrada caducada se retira al leerla', () => {
    const { cache, advance } = createCache();
    cache.set('a', 'uno');
    advance(60_000);

    cache.get('a');

    expect(cache.size).toBe(0);
  });

  it('leer una entrada NO alarga su vida', () => {
    const { cache, advance } = createCache({ ttlMs: 60_000 });
    cache.set('a', 'uno');
    advance(40_000);
    cache.get('a');
    advance(20_000);

    expect(cache.get('a')).toBeUndefined();
  });

  it('guardar de nuevo la misma clave reinicia su plazo y cambia el valor', () => {
    const { cache, advance } = createCache({ ttlMs: 60_000 });
    cache.set('a', 'uno');
    advance(50_000);
    cache.set('a', 'dos');
    advance(50_000);

    expect(cache.get('a')).toBe('dos');
    expect(cache.size).toBe(1);
  });

  it('las claves son independientes', () => {
    const { cache, advance } = createCache({ ttlMs: 60_000 });
    cache.set('a', 'uno');
    advance(30_000);
    cache.set('b', 'dos');
    advance(30_000);

    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe('dos');
  });

  describe('tamaño acotado', () => {
    it('nunca supera maxEntries', () => {
      const { cache } = createCache({ maxEntries: 3 });

      for (let i = 0; i < 20; i++) cache.set(`k${i}`, String(i));

      expect(cache.size).toBe(3);
    });

    it('al llenarse descarta la entrada que lleva más tiempo sin usarse', () => {
      const { cache } = createCache({ maxEntries: 3 });
      cache.set('a', '1');
      cache.set('b', '2');
      cache.set('c', '3');

      cache.set('d', '4');

      expect(cache.get('a')).toBeUndefined();
      expect(cache.get('b')).toBe('2');
      expect(cache.get('c')).toBe('3');
      expect(cache.get('d')).toBe('4');
    });

    it('leer una entrada la salva del descarte (LRU)', () => {
      const { cache } = createCache({ maxEntries: 3 });
      cache.set('a', '1');
      cache.set('b', '2');
      cache.set('c', '3');
      cache.get('a');

      cache.set('d', '4');

      expect(cache.get('a')).toBe('1');
      expect(cache.get('b')).toBeUndefined();
    });

    it('antes de descartar una entrada viva retira las caducadas', () => {
      const { cache, advance } = createCache({ ttlMs: 60_000, maxEntries: 3 });
      cache.set('a', '1');
      cache.set('b', '2');
      advance(30_000);
      cache.set('c', '3');
      advance(30_000); // a y b caducan; c sigue viva

      cache.set('d', '4');

      expect(cache.get('c')).toBe('3');
      expect(cache.get('d')).toBe('4');
      expect(cache.size).toBe(2);
    });

    it('guardar una clave que ya existe en una caché llena no descarta ninguna otra', () => {
      const { cache } = createCache({ maxEntries: 3 });
      cache.set('a', '1');
      cache.set('b', '2');
      cache.set('c', '3');

      cache.set('b', '2bis');

      expect(cache.get('a')).toBe('1');
      expect(cache.get('b')).toBe('2bis');
      expect(cache.get('c')).toBe('3');
    });

    it('con maxEntries = 1 solo recuerda la última', () => {
      const { cache } = createCache({ maxEntries: 1 });
      cache.set('a', '1');
      cache.set('b', '2');

      expect(cache.get('a')).toBeUndefined();
      expect(cache.get('b')).toBe('2');
    });
  });

  it('clear vacía la caché', () => {
    const { cache } = createCache();
    cache.set('a', '1');
    cache.clear();

    expect(cache.size).toBe(0);
    expect(cache.get('a')).toBeUndefined();
  });

  it('rechaza opciones inválidas', () => {
    expect(() => new TtlCache({ ttlMs: 0, maxEntries: 1 })).toThrow(RangeError);
    expect(() => new TtlCache({ ttlMs: -1, maxEntries: 1 })).toThrow(RangeError);
    expect(() => new TtlCache({ ttlMs: 1000, maxEntries: 0 })).toThrow(RangeError);
    expect(() => new TtlCache({ ttlMs: 1000, maxEntries: 1.5 })).toThrow(RangeError);
  });

  it('por defecto usa el reloj del sistema', () => {
    const cache = new TtlCache<number>({ ttlMs: 60_000, maxEntries: 2 });
    cache.set('a', 1);

    expect(cache.get('a')).toBe(1);
  });
});
