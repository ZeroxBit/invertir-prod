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

describe('indicadores en las preferencias', () => {
  const sma = { id: 'sma-1', kind: 'sma', params: { period: 50 }, slot: 0 };
  const rsi = { id: 'rsi-1', kind: 'rsi', params: { period: 14 }, slot: 1 };

  it('lee los indicadores válidos', () => {
    expect(parsePreferences(JSON.stringify({ chartType: 'line', indicators: [sma, rsi] }))).toEqual(
      {
        chartType: 'line',
        indicators: [sma, rsi],
      },
    );
  });

  it('una lista vacía significa "ninguno"; sin el campo, no hay preferencia', () => {
    expect(parsePreferences('{"indicators":[]}')).toEqual({ indicators: [] });
    expect(parsePreferences('{"chartType":"line"}')).toEqual({ chartType: 'line' });
  });

  it('descarta lo corrupto: lo que no es una lista, o los elementos inválidos', () => {
    expect(parsePreferences('{"indicators":"sma"}')).toEqual({});
    expect(parsePreferences('{"indicators":{"0":{"kind":"sma"}}}')).toEqual({});
    expect(
      parsePreferences(
        JSON.stringify({
          indicators: [sma, { id: 'x-1', kind: 'hack', params: {}, slot: 2 }, null, 5],
        }),
      ),
    ).toEqual({ indicators: [sma] });
    expect(
      parsePreferences(JSON.stringify({ indicators: [{ ...sma, params: { period: -4 } }] })),
    ).toEqual({ indicators: [] });
  });

  it('un JSON roto no deja indicadores ni lanza', () => {
    expect(parsePreferences('{"indicators":[{"id":')).toEqual({});
  });

  it('guardar los indicadores conserva el tipo y el intervalo ya guardados', () => {
    const storage = memoryStorage();
    writePreferences({ chartType: 'bars', interval: '1h' }, storage);
    writePreferences({ indicators: [sma, rsi] as never }, storage);

    expect(readPreferences(storage)).toEqual({
      chartType: 'bars',
      interval: '1h',
      indicators: [sma, rsi],
    });
  });

  it('con datos corruptos en el almacenamiento se lee {} y se puede volver a guardar', () => {
    const storage = memoryStorage({ [PREFERENCES_KEY]: '¡no es json!' });
    expect(readPreferences(storage)).toEqual({});

    writePreferences({ indicators: [sma] as never }, storage);
    expect(readPreferences(storage)).toEqual({ indicators: [sma] });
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
