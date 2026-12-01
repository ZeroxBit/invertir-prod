import { TIMEFRAMES } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { CandlesQueryDto } from './candles-query.dto';
import { validateQuery } from './validate-query.test-utils';

const INTERVAL_MESSAGE =
  'interval es obligatorio y debe ser uno de: 1m, 5m, 15m, 30m, 1h, 4h, 1d, 1w, 1M (1m es un minuto y 1M es un mes)';

describe('CandlesQueryDto', () => {
  it.each(TIMEFRAMES)('acepta interval=%s', async (interval) => {
    const result = await validateQuery(CandlesQueryDto, { interval });

    expect(result).toMatchObject({ ok: true, value: { interval } });
  });

  it('solo exige interval; el resto queda sin definir', async () => {
    const result = await validateQuery(CandlesQueryDto, { interval: '1h' });

    expect(result.ok && result.value).toMatchObject({ interval: '1h' });
    expect(result.ok && result.value.from).toBeUndefined();
    expect(result.ok && result.value.to).toBeUndefined();
    expect(result.ok && result.value.limit).toBeUndefined();
  });

  it.each([
    ['falta interval', {}],
    ['interval desconocido', { interval: '2h' }],
    ['interval con otras mayúsculas (1H)', { interval: '1H' }],
    ['interval en mayúscula (1D)', { interval: '1D' }],
    ['interval repetido', { interval: ['1m', '5m'] }],
    ['interval vacío', { interval: '' }],
  ])('rechaza la petición si %s', async (_name, query) => {
    expect(await validateQuery(CandlesQueryDto, query)).toEqual({
      ok: false,
      messages: [INTERVAL_MESSAGE],
    });
  });

  it('distingue 1m (un minuto) de 1M (un mes)', async () => {
    const minute = await validateQuery(CandlesQueryDto, { interval: '1m' });
    const month = await validateQuery(CandlesQueryDto, { interval: '1M' });

    expect(minute.ok && minute.value.interval).toBe('1m');
    expect(month.ok && month.value.interval).toBe('1M');
  });

  it('acepta from y to como fecha o como fecha y hora con zona', async () => {
    const result = await validateQuery(CandlesQueryDto, {
      interval: '1h',
      from: '2026-03-02',
      to: '2026-03-02T21:00:00Z',
    });

    expect(result).toMatchObject({
      ok: true,
      value: { from: '2026-03-02', to: '2026-03-02T21:00:00Z' },
    });
  });

  it('acepta from igual a to', async () => {
    const result = await validateQuery(CandlesQueryDto, {
      interval: '1h',
      from: '2026-03-02T14:30:00Z',
      to: '2026-03-02T09:30:00-05:00',
    });

    expect(result.ok).toBe(true);
  });

  it.each(['2026-02-30', '2026-03-02T14:30:00', 'ayer', '1772409600', '', '2026-13-01'])(
    'rechaza from=%j con un mensaje en español',
    async (from) => {
      const result = await validateQuery(CandlesQueryDto, { interval: '1h', from });

      expect(result).toEqual({
        ok: false,
        messages: [expect.stringMatching(/^from debe ser una fecha ISO 8601 válida/)],
      });
    },
  );

  it.each(['2026-02-30', '2026-03-02T14:30:00', 'mañana'])(
    'rechaza to=%j con un mensaje en español',
    async (to) => {
      const result = await validateQuery(CandlesQueryDto, { interval: '1h', to });

      expect(result).toEqual({
        ok: false,
        messages: [expect.stringMatching(/^to debe ser una fecha ISO 8601 válida/)],
      });
    },
  );

  it('rechaza si to es anterior a from', async () => {
    const result = await validateQuery(CandlesQueryDto, {
      interval: '1h',
      from: '2026-03-03',
      to: '2026-03-02T23:59:59Z',
    });

    expect(result).toEqual({ ok: false, messages: ['to no puede ser anterior a from'] });
  });

  it('compara from y to como instantes, no como texto (zonas distintas)', async () => {
    // 10:00-05:00 son las 15:00 UTC: es posterior a las 14:30 UTC aunque "10" < "14" como texto.
    const result = await validateQuery(CandlesQueryDto, {
      interval: '1h',
      from: '2026-03-02T14:30:00Z',
      to: '2026-03-02T10:00:00-05:00',
    });

    expect(result.ok).toBe(true);
  });

  it('con un from inválido no añade además el error de orden en to', async () => {
    const result = await validateQuery(CandlesQueryDto, {
      interval: '1h',
      from: 'ayer',
      to: '2026-03-02',
    });

    expect(result).toEqual({
      ok: false,
      messages: [expect.stringMatching(/^from debe ser/)],
    });
  });

  it('convierte limit a número y acepta de 1 a 5000', async () => {
    const low = await validateQuery(CandlesQueryDto, { interval: '1m', limit: '1' });
    const high = await validateQuery(CandlesQueryDto, { interval: '1m', limit: '5000' });

    expect(low.ok && low.value.limit).toBe(1);
    expect(high.ok && high.value.limit).toBe(5000);
  });

  it.each(['0', '5001', '-5', '2.5', 'mil', '', '1e3'])(
    'rechaza limit=%j con un solo mensaje en español',
    async (limit) => {
      const result = await validateQuery(CandlesQueryDto, { interval: '1m', limit });

      expect(result).toEqual({
        ok: false,
        messages: ['limit debe ser un número entero entre 1 y 5000'],
      });
    },
  );

  it('acumula los mensajes de varios parámetros inválidos', async () => {
    const result = await validateQuery(CandlesQueryDto, {
      interval: 'x',
      from: 'ayer',
      limit: '0',
    });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.messages).toHaveLength(3);
  });

  it('rechaza los parámetros desconocidos, en español', async () => {
    const result = await validateQuery(CandlesQueryDto, { interval: '1m', page: '2' });

    expect(result).toEqual({
      ok: false,
      messages: ['El parámetro "page" no es válido para este endpoint'],
    });
  });
});
