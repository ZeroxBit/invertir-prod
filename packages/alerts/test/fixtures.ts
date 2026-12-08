import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { DailyClose } from '../src';

/** Las respuestas reales de Twelve Data (AAPL diario) que ya usan los tests de `@invertir/indicators`. */
const FIXTURES = join(__dirname, '..', '..', 'indicators', 'test', 'fixtures', 'twelvedata');

interface RawFixture {
  values: Record<string, string>[];
}

function read(name: string): RawFixture {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8')) as RawFixture;
}

/** Los 500 cierres diarios de AAPL, en orden cronológico ascendente. */
export function aaplCloses(): DailyClose[] {
  return read('time_series')
    .values.map((row) => ({ date: row['datetime'] ?? '', close: Number(row['close']) }))
    .reverse();
}

/** Un indicador de referencia de Twelve Data: fecha a valor. */
export function reference(name: string, key: string): Map<string, number> {
  return new Map(read(name).values.map((row) => [row['datetime'] ?? '', Number(row[key])]));
}
