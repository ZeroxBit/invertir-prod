import { describe, expect, it } from 'vitest';

import { validateQuery } from '../../instruments/dto/validate-query.test-utils';
import { CalendarQueryDto } from './calendar-query.dto';

const valid = async (query: Record<string, unknown>) => {
  const result = await validateQuery(CalendarQueryDto, query);
  if (!result.ok) throw new Error(result.messages.join(' | '));
  return result.value;
};
const invalid = async (query: Record<string, unknown>) => {
  const result = await validateQuery(CalendarQueryDto, query);
  if (result.ok) throw new Error(`Se esperaba un error: ${JSON.stringify(result.value)}`);
  return result.messages;
};

const dateMessage = (property: string) =>
  `${property} debe ser una fecha real con formato AAAA-MM-DD, por ejemplo 2026-03-02`;

describe('CalendarQueryDto (GET /calendar/earnings)', () => {
  it('sin parámetros es válido', async () => {
    expect(await valid({})).toMatchObject({});
  });

  it('acepta from, to y symbol; normaliza el símbolo', async () => {
    expect(await valid({ from: '2026-12-07', to: '2026-12-13', symbol: ' brk.b ' })).toMatchObject({
      from: '2026-12-07',
      to: '2026-12-13',
      symbol: 'BRK.B',
    });
  });

  it('acepta una sola de las dos fechas', async () => {
    expect(await valid({ from: '2026-12-07' })).toMatchObject({ from: '2026-12-07' });
    expect(await valid({ to: '2026-12-07' })).toMatchObject({ to: '2026-12-07' });
  });

  it('acepta un mismo día como from y to', async () => {
    expect(await valid({ from: '2026-12-07', to: '2026-12-07' })).toMatchObject({
      from: '2026-12-07',
    });
  });

  describe('fechas reales', () => {
    it.each(['2026-02-30', '2026-02-29', '2025-02-29', '2026-04-31', '2026-13-01', '2026-00-10'])(
      'rechaza from=%s (no existe)',
      async (from) => {
        expect(await invalid({ from })).toEqual([dateMessage('from')]);
      },
    );

    it.each(['2024-02-29', '2028-02-29', '2000-02-29'])(
      'acepta el 29 de febrero bisiesto %s',
      async (from) => {
        expect(await valid({ from })).toMatchObject({ from });
      },
    );

    it.each(['1900-02-29', '2100-02-29'])('rechaza %s (siglo no bisiesto)', async (to) => {
      expect(await invalid({ to })).toEqual([dateMessage('to')]);
    });

    it.each([
      '2026-1-5',
      '2026/12/07',
      '07-12-2026',
      '20261207',
      '2026-12-07T00:00:00Z',
      '2026-12-07 ',
      ' 2026-12-07',
      'ayer',
      '',
      '2026-12',
    ])('rechaza el formato %j', async (value) => {
      expect(await invalid({ from: value })).toEqual([dateMessage('from')]);
      expect(await invalid({ to: value })).toEqual([dateMessage('to')]);
    });

    it('rechaza una fecha repetida', async () => {
      expect(await invalid({ from: ['2026-12-07', '2026-12-08'] })).toEqual([dateMessage('from')]);
    });

    it('nombra las dos propiedades si las dos son inválidas', async () => {
      expect(new Set(await invalid({ from: '2026-02-30', to: '2026-02-31' }))).toEqual(
        new Set([dateMessage('from'), dateMessage('to')]),
      );
    });
  });

  describe('orden de las fechas', () => {
    it('rechaza to anterior a from', async () => {
      expect(await invalid({ from: '2026-12-08', to: '2026-12-07' })).toEqual([
        'to no puede ser anterior a from',
      ]);
    });

    it('con una fecha inválida no suma el aviso del orden', async () => {
      expect(await invalid({ from: '2026-02-30', to: '2026-01-01' })).toEqual([
        dateMessage('from'),
      ]);
    });
  });

  describe('symbol', () => {
    it.each(['AAPL', 'BRK.B', 'CSPX.L', 'BF-B', 'a'])('acepta %s', async (symbol) => {
      expect(await valid({ symbol })).toMatchObject({ symbol: symbol.toUpperCase() });
    });

    it.each(['AAPL;DROP', 'A'.repeat(21), '$AAPL', '.AAPL', 'A..B'])(
      'rechaza symbol=%j',
      async (symbol) => {
        const messages = await invalid({ symbol });
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatch(/^symbol no es válido/);
      },
    );

    it('un symbol vacío es inválido', async () => {
      const messages = await invalid({ symbol: '' });
      expect(messages[0]).toMatch(/^symbol no es válido/);
    });

    it('rechaza un symbol repetido', async () => {
      expect((await invalid({ symbol: ['AAPL', 'MSFT'] }))[0]).toMatch(/^symbol no es válido/);
    });

    it('con symbol y fechas, cada una se valida por su lado', async () => {
      expect(
        new Set(await invalid({ symbol: 'no válido', from: '2026-02-30', to: '2026-12-01' })),
      ).toEqual(
        new Set([
          dateMessage('from'),
          expect.stringMatching(/^symbol no es válido/) as unknown as string,
        ]),
      );
    });
  });

  it('rechaza parámetros desconocidos', async () => {
    expect(await invalid({ limit: '5' })).toEqual([
      'El parámetro "limit" no es válido para este endpoint',
    ]);
  });
});
