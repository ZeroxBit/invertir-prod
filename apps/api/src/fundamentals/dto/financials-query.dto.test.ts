import { describe, expect, it } from 'vitest';

import { validateQuery } from '../../instruments/dto/validate-query.test-utils';
import { FinancialsQueryDto } from './financials-query.dto';
import { RatiosHistoryQueryDto } from './ratios-history-query.dto';

describe('FinancialsQueryDto', () => {
  it('todo es opcional', async () => {
    const result = await validateQuery(FinancialsQueryDto, {});

    expect(result.ok && result.value.period).toBeUndefined();
    expect(result.ok && result.value.limit).toBeUndefined();
  });

  it.each(['annual', 'quarter'])('acepta period=%s', async (period) => {
    expect(await validateQuery(FinancialsQueryDto, { period })).toMatchObject({
      ok: true,
      value: { period },
    });
  });

  it.each(['year', 'quarterly', 'Annual', '', 'q'])(
    'rechaza period=%j en español',
    async (period) => {
      expect(await validateQuery(FinancialsQueryDto, { period })).toEqual({
        ok: false,
        messages: ['period debe ser uno de: annual, quarter'],
      });
    },
  );

  it('convierte limit a número y acepta de 1 a 24 (el máximo por periodo lo comprueba el servicio)', async () => {
    const low = await validateQuery(FinancialsQueryDto, { limit: '1' });
    const high = await validateQuery(FinancialsQueryDto, { limit: '24' });

    expect(low.ok && low.value.limit).toBe(1);
    expect(high.ok && high.value.limit).toBe(24);
  });

  it.each(['0', '25', '-1', '1.5', 'diez', '', '1e1'])(
    'rechaza limit=%j con un solo mensaje',
    async (limit) => {
      expect(await validateQuery(FinancialsQueryDto, { limit })).toEqual({
        ok: false,
        messages: ['limit debe ser un número entero entre 1 y 12 (años) o 24 (trimestres)'],
      });
    },
  );

  it('rechaza los parámetros desconocidos, en español', async () => {
    expect(await validateQuery(FinancialsQueryDto, { page: '2' })).toEqual({
      ok: false,
      messages: ['El parámetro "page" no es válido para este endpoint'],
    });
  });
});

describe('RatiosHistoryQueryDto', () => {
  it('period es opcional y acepta annual y quarter', async () => {
    expect((await validateQuery(RatiosHistoryQueryDto, {})).ok).toBe(true);
    expect((await validateQuery(RatiosHistoryQueryDto, { period: 'quarter' })).ok).toBe(true);
  });

  it('rechaza un period inválido y cualquier otro parámetro (limit no existe aquí)', async () => {
    expect((await validateQuery(RatiosHistoryQueryDto, { period: 'mes' })).ok).toBe(false);
    expect(await validateQuery(RatiosHistoryQueryDto, { limit: '5' })).toEqual({
      ok: false,
      messages: ['El parámetro "limit" no es válido para este endpoint'],
    });
  });
});
