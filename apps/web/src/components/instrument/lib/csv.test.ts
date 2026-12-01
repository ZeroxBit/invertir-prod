import { describe, expect, it } from 'vitest';
import { CSV_BOM, buildHistoryCsv, csvEscape, csvFileName } from './csv';
import { buildHistoryRows } from './history';
import { makeCandle, utc } from '../../chart/lib/test-helpers';

const ROWS = buildHistoryRows([
  makeCandle(utc(2026, 11, 27), {
    open: 99.5,
    high: 101.25,
    low: 98,
    close: 100,
    volume: 1_000_000,
  }),
  makeCandle(utc(2026, 11, 30), {
    open: 100,
    high: 112,
    low: 99.99,
    close: 110,
    volume: 3_000_000.4,
  }),
  makeCandle(utc(2026, 12, 1), { open: 110, high: 111, low: 94, close: 99, volume: 2_000_000 }),
]);

describe('buildHistoryCsv', () => {
  it('empieza con el BOM de UTF-8 y termina con un salto de línea', () => {
    const csv = buildHistoryCsv(ROWS, { includeVolume: true });

    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('lleva las columnas en español y una fila por vela, de la más antigua a la más reciente', () => {
    const lines = buildHistoryCsv(ROWS, { includeVolume: true }).slice(1).split('\r\n');

    expect(lines[0]).toBe('Fecha,Apertura,Máximo,Mínimo,Cierre,Cambio %,Volumen');
    expect(lines[1]).toBe('2026-11-27,99.5,101.25,98,100,,1000000');
    expect(lines[2]).toBe('2026-11-30,100,112,99.99,110,10.00,3000000');
    expect(lines[3]).toBe('2026-12-01,110,111,94,99,-10.00,2000000');
    expect(lines[4]).toBe('');
    expect(lines).toHaveLength(5);
  });

  it('usa fechas ISO, punto decimal y no separa los miles', () => {
    const csv = buildHistoryCsv(ROWS, { includeVolume: true });

    expect(csv).toContain('2026-11-27');
    expect(csv).toContain(',1000000\r\n'); // sin separador de miles
    expect(csv).toContain('101.25');
    expect(csv).not.toContain('101,25');
  });

  it('sin volumen omite la columna', () => {
    const lines = buildHistoryCsv(ROWS, { includeVolume: false }).slice(1).split('\r\n');

    expect(lines[0]).toBe('Fecha,Apertura,Máximo,Mínimo,Cierre,Cambio %');
    expect(lines[2]).toBe('2026-11-30,100,112,99.99,110,10.00');
  });

  it('sin filas solo trae la cabecera', () => {
    expect(buildHistoryCsv([], { includeVolume: false })).toBe(
      `${CSV_BOM}Fecha,Apertura,Máximo,Mínimo,Cierre,Cambio %\r\n`,
    );
  });

  it('en una divisa conserva los decimales de las cotizaciones', () => {
    const csv = buildHistoryCsv(
      buildHistoryRows([makeCandle(utc(2026, 12, 1), { open: 1.0812, close: 1.08542, volume: 0 })]),
      { includeVolume: false },
    );
    expect(csv).toContain(',1.08542,');
  });
});

describe('csvEscape', () => {
  it('entrecomilla lo que lleva coma, comillas o saltos de línea', () => {
    expect(csvEscape('abc')).toBe('abc');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('di"jo')).toBe('"di""jo"');
    expect(csvEscape('a\nb')).toBe('"a\nb"');
  });
});

describe('csvFileName', () => {
  it('es SÍMBOLO_intervalo_desde_hasta.csv', () => {
    expect(csvFileName('AAPL', '1d', '2026-09-01', '2026-12-01')).toBe(
      'AAPL_diario_2026-09-01_2026-12-01.csv',
    );
    expect(csvFileName('AAPL', '1w', '2025-12-01', '2026-12-01')).toBe(
      'AAPL_semanal_2025-12-01_2026-12-01.csv',
    );
    expect(csvFileName('AAPL', '1M', '1970-01-01', '2026-12-01')).toBe(
      'AAPL_mensual_1970-01-01_2026-12-01.csv',
    );
  });

  it('el símbolo va como slug: EUR/USD → EUR_USD', () => {
    expect(csvFileName('EUR/USD', '1d', '2026-09-01', '2026-12-01')).toBe(
      'EUR_USD_diario_2026-09-01_2026-12-01.csv',
    );
    expect(csvFileName('BRK.B', '1d', '2026-09-01', '2026-12-01')).toBe(
      'BRK.B_diario_2026-09-01_2026-12-01.csv',
    );
  });

  it('descarta los caracteres que no son seguros en un nombre de archivo', () => {
    expect(csvFileName('A/B\\C:D', '1d', '2026-09-01', '2026-12-01')).not.toMatch(/[\\/:]/);
  });
});
