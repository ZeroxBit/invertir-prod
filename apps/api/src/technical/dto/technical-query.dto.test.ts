import { TECHNICAL_TIMEFRAMES } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { validateQuery } from '../../instruments/dto/validate-query.test-utils';
import { TechnicalQueryDto } from './technical-query.dto';

describe('TechnicalQueryDto', () => {
  it('interval es opcional (el servicio usa 1d)', async () => {
    const result = await validateQuery(TechnicalQueryDto, {});

    expect(result.ok && result.value.interval).toBeUndefined();
  });

  it.each(TECHNICAL_TIMEFRAMES)('acepta interval=%s', async (interval) => {
    const result = await validateQuery(TechnicalQueryDto, { interval });

    expect(result).toMatchObject({ ok: true, value: { interval } });
  });

  it.each(['1m', '2h', '1D', '1H', '1W', '1S', '', 'abc'])(
    'rechaza interval=%j con un mensaje en español',
    async (interval) => {
      const result = await validateQuery(TechnicalQueryDto, { interval });

      expect(result).toEqual({
        ok: false,
        messages: [
          'interval debe ser uno de: 5m, 15m, 30m, 1h, 4h, 1d, 1w, 1M (1m no tiene análisis técnico)',
        ],
      });
    },
  );

  it('distingue 1m (un minuto, sin análisis) de 1M (un mes)', async () => {
    expect((await validateQuery(TechnicalQueryDto, { interval: '1M' })).ok).toBe(true);
    expect((await validateQuery(TechnicalQueryDto, { interval: '1m' })).ok).toBe(false);
  });

  it('rechaza un interval repetido y los parámetros desconocidos', async () => {
    expect((await validateQuery(TechnicalQueryDto, { interval: ['1d', '1h'] })).ok).toBe(false);
    expect(await validateQuery(TechnicalQueryDto, { interval: '1d', limit: '5' })).toEqual({
      ok: false,
      messages: ['El parámetro "limit" no es válido para este endpoint'],
    });
  });
});
