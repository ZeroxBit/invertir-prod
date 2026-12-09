import { describe, expect, it } from 'vitest';

import {
  calendarWindow,
  dayCount,
  dayToDate,
  halve,
  retentionFloor,
  shortDay,
  splitIntoChunks,
  utcDay,
} from './days';

describe('utcDay y dayToDate', () => {
  it('el día UTC de un instante, aunque en otra zona ya sea otro día', () => {
    expect(utcDay(new Date('2026-12-09T23:59:59.999Z'))).toBe('2026-12-09');
    expect(utcDay(new Date('2026-12-10T00:00:00.000Z'))).toBe('2026-12-10');
  });

  it('un día pasa a la medianoche UTC y vuelve igual', () => {
    expect(dayToDate('2026-12-09').toISOString()).toBe('2026-12-09T00:00:00.000Z');
    expect(utcDay(dayToDate('2027-03-10'))).toBe('2027-03-10');
  });
});

describe('calendarWindow y retentionFloor', () => {
  it('la ventana va de hoy − 21 días a hoy + 91 días', () => {
    expect(calendarWindow('2026-12-09')).toEqual({ from: '2026-11-18', to: '2027-03-10' });
    expect(dayCount(calendarWindow('2026-12-09'))).toBe(113);
  });

  it('cruza fines de año y años bisiestos sin desplazarse', () => {
    expect(calendarWindow('2028-01-05')).toEqual({ from: '2027-12-15', to: '2028-04-05' });
    expect(calendarWindow('2024-03-01')).toEqual({ from: '2024-02-09', to: '2024-05-31' });
  });

  it('el límite de retención es hoy − 90 días', () => {
    expect(retentionFloor('2026-12-09')).toBe('2026-09-10');
  });
});

describe('dayCount', () => {
  it('cuenta el primer y el último día', () => {
    expect(dayCount({ from: '2026-12-01', to: '2026-12-01' })).toBe(1);
    expect(dayCount({ from: '2026-12-01', to: '2026-12-14' })).toBe(14);
    expect(dayCount({ from: '2026-12-30', to: '2027-01-02' })).toBe(4);
  });
});

describe('splitIntoChunks', () => {
  it('parte la ventana en trozos de 14 días, el último más corto', () => {
    const chunks = splitIntoChunks({ from: '2026-11-18', to: '2027-03-10' }, 14);
    expect(chunks).toHaveLength(9);
    expect(chunks[0]).toEqual({ from: '2026-11-18', to: '2026-12-01' });
    expect(chunks[1]).toEqual({ from: '2026-12-02', to: '2026-12-15' });
    expect(chunks[7]).toEqual({ from: '2027-02-24', to: '2027-03-09' });
    expect(chunks[8]).toEqual({ from: '2027-03-10', to: '2027-03-10' });
  });

  it('los trozos son contiguos, sin huecos ni solapes, y cubren toda la ventana', () => {
    const window = { from: '2026-11-18', to: '2027-03-10' };
    const chunks = splitIntoChunks(window, 14);
    expect(chunks[0]?.from).toBe(window.from);
    expect(chunks.at(-1)?.to).toBe(window.to);
    expect(chunks.reduce((sum, chunk) => sum + dayCount(chunk), 0)).toBe(dayCount(window));
    for (let index = 1; index < chunks.length; index++) {
      expect(dayCount({ from: chunks[index - 1]!.to, to: chunks[index]!.from })).toBe(2);
    }
  });

  it('un rango corto es un solo trozo', () => {
    expect(splitIntoChunks({ from: '2026-12-01', to: '2026-12-05' }, 14)).toEqual([
      { from: '2026-12-01', to: '2026-12-05' },
    ]);
  });
});

describe('halve', () => {
  it('parte en dos mitades contiguas', () => {
    expect(halve({ from: '2026-12-02', to: '2026-12-15' })).toEqual([
      { from: '2026-12-02', to: '2026-12-08' },
      { from: '2026-12-09', to: '2026-12-15' },
    ]);
  });

  it('con un número impar de días, la primera mitad es la mayor', () => {
    expect(halve({ from: '2026-12-09', to: '2026-12-15' })).toEqual([
      { from: '2026-12-09', to: '2026-12-12' },
      { from: '2026-12-13', to: '2026-12-15' },
    ]);
  });

  it('dos días dan dos días de uno', () => {
    expect(halve({ from: '2026-12-09', to: '2026-12-10' })).toEqual([
      { from: '2026-12-09', to: '2026-12-09' },
      { from: '2026-12-10', to: '2026-12-10' },
    ]);
  });

  it('un solo día no se puede partir', () => {
    expect(() => halve({ from: '2026-12-09', to: '2026-12-09' })).toThrow('No se puede partir');
  });
});

describe('shortDay', () => {
  it('día y mes abreviado en español, sin cero a la izquierda', () => {
    expect(shortDay('2026-11-18')).toBe('18 nov');
    expect(shortDay('2027-03-10')).toBe('10 mar');
    expect(shortDay('2026-01-05')).toBe('5 ene');
    expect(shortDay('2026-12-31')).toBe('31 dic');
  });
});
