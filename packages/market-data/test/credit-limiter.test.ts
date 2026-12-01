import { describe, expect, it } from 'vitest';

import { CreditLimiter, MarketDataError } from '../src';
import { createFakeClock } from './helpers';

function setup(opts: { perMinute?: number; perDay?: number; start: string }) {
  const clock = createFakeClock(opts.start);
  const limiter = new CreditLimiter({
    perMinute: opts.perMinute ?? 8,
    perDay: opts.perDay ?? 800,
    now: clock.now,
    sleep: clock.sleep,
  });
  return { clock, limiter };
}

describe('CreditLimiter', () => {
  it('concede los créditos sin esperar mientras quepan en el minuto', async () => {
    const { clock, limiter } = setup({ start: '2026-11-30T12:00:10Z' });
    await limiter.acquire(3);
    await limiter.acquire(5);
    expect(clock.sleeps).toEqual([]);
    expect(limiter.usage()).toMatchObject({ minuteUsed: 8, dayUsed: 8 });
  });

  it('espera al inicio del minuto siguiente cuando se agota el cupo del minuto', async () => {
    const { clock, limiter } = setup({ start: '2026-11-30T12:00:50Z' });
    await limiter.acquire(8);
    await limiter.acquire(1);
    expect(clock.sleeps).toEqual([10_000]);
    expect(new Date(clock.now()).toISOString()).toBe('2026-11-30T12:01:00.000Z');
    // Tras esperar, el contador del minuto nuevo solo tiene el crédito pedido.
    expect(limiter.usage()).toMatchObject({ minuteUsed: 1, dayUsed: 9 });
  });

  it('usa ventanas alineadas al minuto de reloj, no deslizantes', async () => {
    const { clock, limiter } = setup({ start: '2026-11-30T12:00:59.500Z' });
    await limiter.acquire(8);
    // Solo 500 ms después ya es otro minuto de reloj: hay créditos nuevos sin esperar.
    clock.advance(500);
    await limiter.acquire(8);
    expect(clock.sleeps).toEqual([]);
  });

  it('al principio del minuto exacto espera el minuto completo', async () => {
    const { clock, limiter } = setup({ start: '2026-11-30T12:00:00Z' });
    await limiter.acquire(8);
    await limiter.acquire(1);
    expect(clock.sleeps).toEqual([60_000]);
  });

  it('con cost = 0 no consume ni espera, aunque el cupo esté agotado', async () => {
    const { clock, limiter } = setup({ perMinute: 2, perDay: 2, start: '2026-11-30T12:00:30Z' });
    await limiter.acquire(2);
    await limiter.acquire(0);
    expect(clock.sleeps).toEqual([]);
    expect(limiter.usage()).toMatchObject({ minuteUsed: 2, dayUsed: 2 });
  });

  it('lanza budget_exhausted (no reintentable) cuando se agota el cupo diario', async () => {
    const { clock, limiter } = setup({ perMinute: 8, perDay: 10, start: '2026-11-30T12:00:00Z' });
    await limiter.acquire(8);
    await limiter.acquire(2); // espera al minuto siguiente
    expect(clock.sleeps).toEqual([60_000]);

    const error = await limiter.acquire(1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MarketDataError);
    expect(error).toMatchObject({ code: 'budget_exhausted', retryable: false });
    // No esperó: el error es inmediato.
    expect(clock.sleeps).toEqual([60_000]);
  });

  it('comprueba el cupo diario antes de esperar al minuto siguiente', async () => {
    const { clock, limiter } = setup({ perMinute: 8, perDay: 9, start: '2026-11-30T12:00:00Z' });
    await limiter.acquire(8);
    await expect(limiter.acquire(2)).rejects.toMatchObject({ code: 'budget_exhausted' });
    expect(clock.sleeps).toEqual([]);
  });

  it('reinicia el cupo diario a las 00:00 UTC', async () => {
    const { clock, limiter } = setup({ perMinute: 8, perDay: 8, start: '2026-11-30T23:59:30Z' });
    await limiter.acquire(8);
    await expect(limiter.acquire(1)).rejects.toMatchObject({ code: 'budget_exhausted' });

    clock.set('2026-12-01T00:00:00Z');
    await limiter.acquire(8);
    expect(limiter.usage()).toMatchObject({ minuteUsed: 8, dayUsed: 8 });
  });

  it('el día termina a medianoche UTC aunque en otras zonas siga siendo el mismo día', async () => {
    // 23:59 UTC del 30 de nov. sigue siendo el día 30; un minuto después ya es el día 1.
    const { clock, limiter } = setup({ perMinute: 8, perDay: 8, start: '2026-11-30T23:59:59Z' });
    await limiter.acquire(8);
    clock.advance(1_000);
    await expect(limiter.acquire(1)).resolves.toBeUndefined();
  });

  it('si la espera al minuto siguiente cruza la medianoche, el contador diario empieza de cero', async () => {
    const { limiter, clock } = setup({ perMinute: 8, perDay: 11, start: '2026-11-30T23:59:50Z' });
    await limiter.acquire(8);
    await limiter.acquire(3); // cabe en el día, pero no en el minuto: espera hasta las 00:00 UTC
    expect(clock.sleeps).toEqual([10_000]);
    expect(limiter.usage()).toMatchObject({ minuteUsed: 3, dayUsed: 3 });
  });

  it('rechaza un coste que nunca cabría en un minuto', async () => {
    const { limiter } = setup({ perMinute: 8, start: '2026-11-30T12:00:00Z' });
    await expect(limiter.acquire(9)).rejects.toMatchObject({
      code: 'bad_request',
      retryable: false,
    });
  });

  it('rechaza costes que no son enteros no negativos', async () => {
    const { limiter } = setup({ start: '2026-11-30T12:00:00Z' });
    await expect(limiter.acquire(-1)).rejects.toBeInstanceOf(RangeError);
    await expect(limiter.acquire(1.5)).rejects.toBeInstanceOf(RangeError);
    await expect(limiter.acquire(Number.NaN)).rejects.toBeInstanceOf(RangeError);
  });

  it('atiende las peticiones concurrentes en orden de llegada', async () => {
    const { limiter } = setup({ perMinute: 4, start: '2026-11-30T12:00:00Z' });
    const order: string[] = [];
    const first = limiter.acquire(3).then(() => order.push('a'));
    const second = limiter.acquire(3).then(() => order.push('b')); // no cabe: espera al minuto siguiente
    const third = limiter.acquire(1).then(() => order.push('c')); // cabría, pero va detrás de b
    await Promise.all([first, second, third]);
    expect(order).toEqual(['a', 'b', 'c']);
  });

  it('un rechazo no bloquea las peticiones siguientes', async () => {
    const { limiter } = setup({ perMinute: 8, perDay: 8, start: '2026-11-30T12:00:00Z' });
    const rejected = limiter.acquire(9);
    const accepted = limiter.acquire(8);
    await expect(rejected).rejects.toBeInstanceOf(MarketDataError);
    await expect(accepted).resolves.toBeUndefined();
  });

  it('acepta un reloj que devuelve Date', async () => {
    const limiter = new CreditLimiter({
      perMinute: 1,
      perDay: 10,
      now: () => new Date('2026-11-30T12:00:30Z'),
      sleep: async () => {
        throw new Error('no debería esperar');
      },
    });
    await limiter.acquire(1);
    expect(limiter.usage().minuteUsed).toBe(1);
  });

  describe('observeMinuteUsed', () => {
    it('sube el contador del minuto al valor que informa el proveedor, nunca lo baja', async () => {
      const { clock, limiter } = setup({ start: '2026-11-30T12:00:10Z' });
      await limiter.acquire(2);
      limiter.observeMinuteUsed(6);
      expect(limiter.usage().minuteUsed).toBe(6);
      limiter.observeMinuteUsed(1);
      expect(limiter.usage().minuteUsed).toBe(6);
      limiter.observeMinuteUsed(Number.NaN);
      limiter.observeMinuteUsed(-3);
      expect(limiter.usage().minuteUsed).toBe(6);

      // Con 6 usados por otro proceso, 3 créditos más ya no caben en este minuto.
      await limiter.acquire(3);
      expect(clock.sleeps).toEqual([50_000]);
    });
  });

  describe('constructor', () => {
    it.each([0, -1, 1.5, Number.NaN])('rechaza perMinute = %s', (value) => {
      expect(() => new CreditLimiter({ perMinute: value, perDay: 800 })).toThrow(RangeError);
    });

    it.each([0, -5, 2.5, Number.POSITIVE_INFINITY])('rechaza perDay = %s', (value) => {
      expect(() => new CreditLimiter({ perMinute: 8, perDay: value })).toThrow(RangeError);
    });

    it('expone los límites', () => {
      const limiter = new CreditLimiter({ perMinute: 8, perDay: 800 });
      expect(limiter.perMinute).toBe(8);
      expect(limiter.perDay).toBe(800);
      expect(limiter.usage()).toEqual({ minuteUsed: 0, minuteLimit: 8, dayUsed: 0, dayLimit: 800 });
    });
  });
});

describe('CreditLimiter: minIntervalMs', () => {
  function withInterval(minIntervalMs: number, start = '2026-11-30T12:00:10Z', perMinute = 60) {
    const clock = createFakeClock(start);
    const limiter = new CreditLimiter({
      perMinute,
      perDay: 25,
      minIntervalMs,
      now: clock.now,
      sleep: clock.sleep,
    });
    return { clock, limiter };
  }

  it('la primera concesión no espera y las siguientes se separan al menos minIntervalMs', async () => {
    const { clock, limiter } = withInterval(1100);
    await limiter.acquire(1);
    expect(clock.sleeps).toEqual([]);
    await limiter.acquire(1);
    await limiter.acquire(1);
    expect(clock.sleeps).toEqual([1100, 1100]);
  });

  it('solo espera lo que falta desde la última concesión', async () => {
    const { clock, limiter } = withInterval(1100);
    await limiter.acquire(1);
    clock.advance(400);
    await limiter.acquire(1);
    expect(clock.sleeps).toEqual([700]);
    clock.advance(5000);
    await limiter.acquire(1);
    expect(clock.sleeps).toEqual([700]);
  });

  it('con cost = 0 no espera ni cuenta como concesión', async () => {
    const { clock, limiter } = withInterval(1100);
    await limiter.acquire(1);
    await limiter.acquire(0);
    expect(clock.sleeps).toEqual([]);
    await limiter.acquire(1);
    expect(clock.sleeps).toEqual([1100]);
  });

  it('el cupo diario agotado lanza budget_exhausted sin esperar el intervalo', async () => {
    const clock = createFakeClock('2026-11-30T12:00:10Z');
    const limiter = new CreditLimiter({
      perMinute: 60,
      perDay: 1,
      minIntervalMs: 1100,
      now: clock.now,
      sleep: clock.sleep,
    });
    await limiter.acquire(1);
    await expect(limiter.acquire(1)).rejects.toMatchObject({ code: 'budget_exhausted' });
    expect(clock.sleeps).toEqual([]);
  });

  it('se combina con el límite por minuto', async () => {
    const { clock, limiter } = withInterval(1000, '2026-11-30T12:00:55Z', 2);
    await limiter.acquire(1);
    await limiter.acquire(1); // espera 1000 ms (intervalo): ya es :56
    await limiter.acquire(1); // espera 1000 ms (intervalo), y como no cabe en el minuto, 3000 ms más
    expect(clock.sleeps).toEqual([1000, 1000, 3000]);
    expect(new Date(clock.now()).toISOString()).toBe('2026-11-30T12:01:00.000Z');
  });

  it('sin minIntervalMs (o con 0) no cambia el comportamiento', async () => {
    const { clock, limiter } = withInterval(0);
    await limiter.acquire(1);
    await limiter.acquire(1);
    expect(clock.sleeps).toEqual([]);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('rechaza minIntervalMs = %s', (value) => {
    expect(() => new CreditLimiter({ perMinute: 8, perDay: 800, minIntervalMs: value })).toThrow(
      RangeError,
    );
  });
});
