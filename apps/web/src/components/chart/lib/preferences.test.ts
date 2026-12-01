import { describe, expect, it, vi } from 'vitest';
import {
  PREFERENCES_KEY,
  parsePreferences,
  readPreferences,
  writePreferences,
  type PreferencesStorage,
} from './preferences';

function memoryStorage(initial: Record<string, string> = {}): PreferencesStorage & {
  data: Record<string, string>;
} {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

describe('parsePreferences', () => {
  it('lee el tipo de gráfico y el intervalo', () => {
    expect(parsePreferences('{"chartType":"line","interval":"1h"}')).toEqual({
      chartType: 'line',
      interval: '1h',
    });
  });

  it('descarta los valores inválidos y los datos corruptos', () => {
    expect(parsePreferences('{"chartType":"pastel","interval":"2h"}')).toEqual({});
    expect(parsePreferences('{"chartType":"area","interval":3}')).toEqual({ chartType: 'area' });
    expect(parsePreferences('no es json')).toEqual({});
    expect(parsePreferences('42')).toEqual({});
    expect(parsePreferences('null')).toEqual({});
    expect(parsePreferences(null)).toEqual({});
    expect(parsePreferences('')).toEqual({});
  });
});

describe('readPreferences y writePreferences', () => {
  it('guarda y recupera, y cada guardado conserva lo anterior', () => {
    const storage = memoryStorage();
    writePreferences({ chartType: 'bars' }, storage);
    writePreferences({ interval: '5m' }, storage);

    expect(JSON.parse(storage.data[PREFERENCES_KEY] ?? '{}')).toEqual({
      chartType: 'bars',
      interval: '5m',
    });
    expect(readPreferences(storage)).toEqual({ chartType: 'bars', interval: '5m' });
  });

  it('sin almacenamiento devuelve {} y no lanza al guardar', () => {
    expect(readPreferences(null)).toEqual({});
    expect(() => writePreferences({ chartType: 'area' }, null)).not.toThrow();
  });

  it('si el almacenamiento lanza (modo privado, cuota llena), no pasa nada', () => {
    const broken: PreferencesStorage = {
      getItem: vi.fn(() => {
        throw new Error('SecurityError');
      }),
      setItem: vi.fn(() => {
        throw new Error('QuotaExceededError');
      }),
    };
    expect(readPreferences(broken)).toEqual({});
    expect(() => writePreferences({ interval: '1d' }, broken)).not.toThrow();
  });
});
