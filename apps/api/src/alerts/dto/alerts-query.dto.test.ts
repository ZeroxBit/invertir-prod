import { describe, expect, it } from 'vitest';

import { validateQuery } from '../../instruments/dto/validate-query.test-utils';
import { AlertsQueryDto } from './alerts-query.dto';

describe('AlertsQueryDto', () => {
  it('sin símbolo es válido', async () => {
    expect(await validateQuery(AlertsQueryDto, {})).toMatchObject({ ok: true });
  });

  it('normaliza el símbolo', async () => {
    expect(await validateQuery(AlertsQueryDto, { symbol: ' brk.b ' })).toEqual({
      ok: true,
      value: expect.objectContaining({ symbol: 'BRK.B' }),
    });
  });

  it.each(['A'.repeat(21), 'A$B', 'AA..PL', ''])('rechaza el símbolo "%s"', async (symbol) => {
    const result = await validateQuery(AlertsQueryDto, { symbol });
    expect(result.ok).toBe(false);
  });

  it('rechaza parámetros desconocidos', async () => {
    expect(await validateQuery(AlertsQueryDto, { status: 'active' })).toMatchObject({ ok: false });
  });
});
