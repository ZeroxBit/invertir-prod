import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { useTimeZone } from '../common/time-zone.test-utils';
import { ParseTransactionInputPipe } from './parse-transaction-input.pipe';

const buy = (date: string) => ({
  type: 'buy',
  symbol: 'AAPL',
  date,
  quantity: '10',
  price: '150',
});

const errorsOf = (pipe: ParseTransactionInputPipe, body: unknown): string[] => {
  try {
    pipe.transform(body);
  } catch (error) {
    if (error instanceof BadRequestException) {
      return [(error.getResponse() as { message: string[] }).message].flat();
    }
    throw error;
  }
  throw new Error('Se esperaba un 400');
};

describe('ParseTransactionInputPipe: "hoy" es el de la zona horaria del sistema', () => {
  // La máquina del usuario está en UTC-5; la web calcula "hoy" con la hora local del navegador.
  useTimeZone('America/Bogota');

  it('a las 00:30 locales (05:30 UTC) se acepta la fecha local de hoy y se rechaza la de mañana', () => {
    const pipe = new ParseTransactionInputPipe(() => new Date('2026-04-01T05:30:00.000Z'));

    expect(pipe.transform(buy('2026-04-01')).date).toBe('2026-04-01');
    expect(errorsOf(pipe, buy('2026-04-02'))).toEqual([
      'date no puede ser futura (hoy es 2026-04-01)',
    ]);
  });

  it('a las 23:30 locales (04:30 UTC del día siguiente) hoy sigue siendo el día local, no el de UTC', () => {
    const pipe = new ParseTransactionInputPipe(() => new Date('2026-04-02T04:30:00.000Z'));

    expect(pipe.transform(buy('2026-04-01')).date).toBe('2026-04-01');
    expect(errorsOf(pipe, buy('2026-04-02'))).toEqual([
      'date no puede ser futura (hoy es 2026-04-01)',
    ]);
  });

  it('a las 00:30 locales de un cambio de día, el día anterior ya es pasado', () => {
    const pipe = new ParseTransactionInputPipe(() => new Date('2026-04-02T05:30:00.000Z'));

    expect(pipe.transform(buy('2026-04-02')).date).toBe('2026-04-02');
    expect(pipe.transform(buy('2026-04-01')).date).toBe('2026-04-01');
    expect(errorsOf(pipe, buy('2026-04-03'))).toHaveLength(1);
  });

  it('cambia con la zona del sistema (la misma hora, otro "hoy")', () => {
    const pipe = new ParseTransactionInputPipe(() => new Date('2026-04-01T20:00:00.000Z'));
    expect(errorsOf(pipe, buy('2026-04-02'))).toHaveLength(1);

    process.env['TZ'] = 'Asia/Tokyo'; // allí ya son las 05:00 del 2 de abril
    expect(pipe.transform(buy('2026-04-02')).date).toBe('2026-04-02');
    process.env['TZ'] = 'America/Bogota';
  });
});
