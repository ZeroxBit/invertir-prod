import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, getEarningsCalendar } from '@/lib/api';
import { loadCalendarWeek, loadNextEarnings } from './load';
import { makeCalendar, makeEarning } from './test-fixtures';

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getEarningsCalendar: vi.fn(),
}));

const getCalendarMock = vi.mocked(getEarningsCalendar);

beforeEach(() => {
  getCalendarMock.mockReset();
});

describe('loadCalendarWeek', () => {
  it('pide de lunes a domingo, sin caché y con un tiempo máximo', async () => {
    const response = makeCalendar([makeEarning('AAPL')]);
    getCalendarMock.mockResolvedValue(response);

    await expect(loadCalendarWeek('2026-12-28')).resolves.toBe(response);

    expect(getCalendarMock).toHaveBeenCalledWith(
      { from: '2026-12-28', to: '2027-01-03' },
      { cache: 'no-store', timeoutMs: 5_000 },
    );
  });

  it.each([
    ['la API responde con un error', () => getCalendarMock.mockRejectedValue(new ApiError(500))],
    ['no hay red', () => getCalendarMock.mockRejectedValue(new ApiError(0))],
    ['pasa algo inesperado', () => getCalendarMock.mockRejectedValue(new RangeError('bug'))],
    ['la respuesta no es el calendario', () => getCalendarMock.mockResolvedValue({} as never)],
    ['la respuesta es null', () => getCalendarMock.mockResolvedValue(null as never)],
  ])('si %s devuelve null y nunca lanza', async (_name, fail) => {
    fail();

    await expect(loadCalendarWeek('2026-12-07')).resolves.toBeNull();
  });
});

describe('loadNextEarnings', () => {
  it('pide el símbolo desde hoy hasta 91 días después, sin caché', async () => {
    getCalendarMock.mockResolvedValue(makeCalendar([]));

    await loadNextEarnings('AAPL', '2026-12-09');

    expect(getCalendarMock).toHaveBeenCalledWith(
      { symbol: 'AAPL', from: '2026-12-09', to: '2027-03-10' },
      { cache: 'no-store', timeoutMs: 4_000 },
    );
  });

  it('devuelve la primera presentación', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([
        makeEarning('AAPL', { date: '2027-01-27' }),
        makeEarning('AAPL', { date: '2027-04-28' }),
      ]),
    );

    const next = await loadNextEarnings('AAPL', '2026-12-09');

    expect(next?.date).toBe('2027-01-27');
  });

  it('aunque la API no las devuelva en orden, elige la más próxima', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([
        makeEarning('AAPL', { date: '2027-02-10' }),
        makeEarning('AAPL', { date: '2027-01-27' }),
      ]),
    );

    expect((await loadNextEarnings('AAPL', '2026-12-09'))?.date).toBe('2027-01-27');
  });

  it('la de hoy cuenta, y descarta lo anterior a hoy y lo de otra empresa', async () => {
    getCalendarMock.mockResolvedValue(
      makeCalendar([
        makeEarning('AAPL', { date: '2026-12-08' }),
        makeEarning('MSFT', { date: '2026-12-09' }),
        makeEarning('AAPL', { date: '2026-12-09', hour: 'bmo' }),
      ]),
    );

    const next = await loadNextEarnings('AAPL', '2026-12-09');

    expect(next).toMatchObject({ symbol: 'AAPL', date: '2026-12-09', hour: 'bmo' });
  });

  describe('salta las presentaciones que ya se publicaron', () => {
    it('hoy mismo, la de una empresa que presentó antes de la apertura (tiene BPA real) no cuenta: va la siguiente', async () => {
      getCalendarMock.mockResolvedValue(
        makeCalendar([
          makeEarning('AAPL', { date: '2026-12-09', hour: 'bmo', epsActual: 2.4 }),
          makeEarning('AAPL', { date: '2027-01-27', hour: 'amc' }),
        ]),
      );

      const next = await loadNextEarnings('AAPL', '2026-12-09');

      expect(next).toMatchObject({ date: '2027-01-27', hour: 'amc' });
    });

    it('basta con los ingresos reales', async () => {
      getCalendarMock.mockResolvedValue(
        makeCalendar([
          makeEarning('AAPL', { date: '2026-12-09', epsActual: null, revenueActual: 9e9 }),
          makeEarning('AAPL', { date: '2027-02-03' }),
        ]),
      );

      expect((await loadNextEarnings('AAPL', '2026-12-09'))?.date).toBe('2027-02-03');
    });

    it('la de hoy que todavía no presentó (sin reales) sí cuenta', async () => {
      getCalendarMock.mockResolvedValue(
        makeCalendar([makeEarning('AAPL', { date: '2026-12-09', hour: 'amc' })]),
      );

      expect(await loadNextEarnings('AAPL', '2026-12-09')).toMatchObject({
        date: '2026-12-09',
        hour: 'amc',
      });
    });

    it('si todas las del rango ya se publicaron, null', async () => {
      getCalendarMock.mockResolvedValue(
        makeCalendar([makeEarning('AAPL', { date: '2026-12-09', epsActual: 2.4 })]),
      );

      await expect(loadNextEarnings('AAPL', '2026-12-09')).resolves.toBeNull();
    });
  });

  it('sin ninguna presentación, null', async () => {
    getCalendarMock.mockResolvedValue(makeCalendar([]));

    await expect(loadNextEarnings('AAPL', '2026-12-09')).resolves.toBeNull();
  });

  it('ignora una fecha que no es de calendario en vez de romperse', async () => {
    getCalendarMock.mockResolvedValue(makeCalendar([makeEarning('AAPL', { date: 'pronto' })]));

    await expect(loadNextEarnings('AAPL', '2026-12-09')).resolves.toBeNull();
  });

  it.each([
    ['la API responde con un error', () => getCalendarMock.mockRejectedValue(new ApiError(500))],
    ['no hay red', () => getCalendarMock.mockRejectedValue(new ApiError(0))],
    ['pasa algo inesperado', () => getCalendarMock.mockRejectedValue(new RangeError('bug'))],
    ['la respuesta no es el calendario', () => getCalendarMock.mockResolvedValue({} as never)],
  ])('si %s devuelve null y nunca lanza', async (_name, fail) => {
    fail();

    await expect(loadNextEarnings('AAPL', '2026-12-09')).resolves.toBeNull();
  });
});
