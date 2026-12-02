import { describe, expect, it } from 'vitest';
import { SERIES_PALETTE_SIZE } from '../colors';
import {
  addBlockedReason,
  addIndicator,
  countOverlays,
  countPanels,
  parseIndicators,
  removeIndicator,
  updateIndicator,
} from './config';
import { defaultParams } from './definitions';
import {
  INDICATOR_KINDS,
  MAX_OVERLAYS,
  MAX_PANELS,
  OVERLAY_KINDS,
  PANEL_KINDS,
  type IndicatorInstance,
} from './types';

/** Añade y devuelve la lista (falla el test si no se pudo). */
function add(
  list: readonly IndicatorInstance[],
  kind: (typeof INDICATOR_KINDS)[number],
  interval: Parameters<typeof addIndicator>[2] = '1d',
  params?: Record<string, number>,
): IndicatorInstance[] {
  const result = addIndicator(list, kind, interval, params);
  if (!result.ok) throw new Error(result.reason);
  return result.instances;
}

describe('addIndicator', () => {
  it('añade con los parámetros por defecto, un id único y el primer color libre', () => {
    const result = addIndicator([], 'sma', '1d');

    expect(result).toEqual({
      ok: true,
      added: { id: 'sma-1', kind: 'sma', params: { period: 20 }, slot: 0 },
      instances: [{ id: 'sma-1', kind: 'sma', params: { period: 20 }, slot: 0 }],
    });
  });

  it('permite varias instancias del mismo tipo (SMA 20 y SMA 50), cada una con su id y su color', () => {
    let list = add([], 'sma');
    list = add(list, 'sma', '1d', { period: 50 });

    expect(list.map((i) => [i.id, i.params.period, i.slot])).toEqual([
      ['sma-1', 20, 0],
      ['sma-2', 50, 1],
    ]);
  });

  it('reutiliza el id y el color que quedan libres al quitar uno', () => {
    let list = add(add(add([], 'sma'), 'ema'), 'sma');
    list = removeIndicator(list, 'sma-1');
    list = add(list, 'wma');

    expect(list.map((i) => [i.id, i.slot])).toEqual([
      ['ema-1', 1],
      ['sma-2', 2],
      ['wma-1', 0],
    ]);
  });

  it('no modifica la lista recibida', () => {
    const original: IndicatorInstance[] = [];
    add(original, 'rsi');
    expect(original).toEqual([]);
  });
});

describe('límites de instancias', () => {
  it(`admite hasta ${MAX_OVERLAYS} superpuestos y avisa con un mensaje claro al llegar`, () => {
    let list: IndicatorInstance[] = [];
    for (let i = 0; i < MAX_OVERLAYS; i += 1) list = add(list, 'sma', '1d', { period: 5 + i });

    expect(countOverlays(list)).toBe(MAX_OVERLAYS);
    expect(addBlockedReason(list, 'ema', '1d')).toBe(
      'Máximo 8 indicadores sobre el precio: quita alguno para añadir otro',
    );
    expect(addIndicator(list, 'ema', '1d')).toEqual({
      ok: false,
      reason: 'Máximo 8 indicadores sobre el precio: quita alguno para añadir otro',
    });
    // Un panel sí se puede añadir: los máximos son independientes.
    expect(addBlockedReason(list, 'rsi', '1d')).toBeNull();
  });

  it(`admite hasta ${MAX_PANELS} paneles y avisa al llegar`, () => {
    let list: IndicatorInstance[] = [];
    for (const kind of ['rsi', 'macd', 'atr', 'obv'] as const) list = add(list, kind);

    expect(countPanels(list)).toBe(MAX_PANELS);
    expect(addBlockedReason(list, 'cci', '1d')).toBe(
      'Máximo 4 paneles de indicadores: quita alguno para añadir otro',
    );
    expect(addBlockedReason(list, 'sma', '1d')).toBeNull();
    expect(addIndicator(list, 'rsi', '1d').ok).toBe(false);
  });

  it('quitar uno libera su sitio', () => {
    let list: IndicatorInstance[] = [];
    for (const kind of ['rsi', 'macd', 'atr', 'obv'] as const) list = add(list, kind);
    list = removeIndicator(list, 'atr-1');

    expect(addBlockedReason(list, 'cci', '1d')).toBeNull();
  });

  it('con el máximo de todo hay colores para todos y ninguno se repite', () => {
    let list: IndicatorInstance[] = [];
    for (let i = 0; i < MAX_OVERLAYS; i += 1) list = add(list, 'ema', '1d', { period: 5 + i });
    for (const kind of PANEL_KINDS.slice(0, MAX_PANELS)) list = add(list, kind);

    expect(list).toHaveLength(MAX_OVERLAYS + MAX_PANELS);
    expect(new Set(list.map((i) => i.slot)).size).toBe(list.length);
    expect(MAX_OVERLAYS + MAX_PANELS).toBeLessThanOrEqual(SERIES_PALETTE_SIZE);
  });

  it('el VWAP está bloqueado con velas diarias, semanales y mensuales, con su explicación', () => {
    for (const interval of ['1d', '1w', '1M'] as const) {
      expect(addBlockedReason([], 'vwap', interval)).toBe(
        'El VWAP solo está disponible con intervalos intradía (de 1m a 4h)',
      );
      expect(addIndicator([], 'vwap', interval).ok).toBe(false);
    }
    for (const interval of ['1m', '5m', '15m', '30m', '1h', '4h'] as const) {
      expect(addBlockedReason([], 'vwap', interval)).toBeNull();
    }
  });
});

describe('removeIndicator y updateIndicator', () => {
  const list = add(add([], 'sma'), 'rsi');

  it('quita por id y, si no existe, deja la lista igual', () => {
    expect(removeIndicator(list, 'sma-1').map((i) => i.id)).toEqual(['rsi-1']);
    expect(removeIndicator(list, 'nada-9')).toEqual(list);
  });

  it('cambia los parámetros conservando el id, el color y el orden', () => {
    const updated = updateIndicator(list, 'sma-1', { period: 200 });

    expect(updated).toEqual([
      { id: 'sma-1', kind: 'sma', params: { period: 200 }, slot: 0 },
      list[1],
    ]);
    expect(list[0]?.params).toEqual({ period: 20 });
  });
});

describe('parseIndicators (lo leído de localStorage)', () => {
  const valid = [
    { id: 'sma-1', kind: 'sma', params: { period: 50 }, slot: 0 },
    { id: 'macd-1', kind: 'macd', params: { fast: 12, slow: 26, signal: 9 }, slot: 3 },
  ];

  it('conserva lo válido, y serializar y leer da lo mismo', () => {
    const list = add(add(add([], 'sma'), 'bollinger'), 'rsi');
    expect(parseIndicators(JSON.parse(JSON.stringify(list)))).toEqual(list);
    expect(parseIndicators(valid)).toEqual(valid);
  });

  it.each([undefined, null, 'sma', 42, true, {}, { 0: valid[0] }])(
    'si no es una lista (%j) no hay indicadores',
    (value) => {
      expect(parseIndicators(value)).toEqual([]);
    },
  );

  it('descarta los elementos que no cumplen el esquema y conserva el resto', () => {
    const items = [
      valid[0],
      null,
      'texto',
      7,
      { id: 'x-1', kind: 'desconocido', params: {}, slot: 1 },
      { id: 'sma-2', kind: 'sma', params: { period: 1 }, slot: 2 }, // fuera de rango
      { id: 'sma-3', kind: 'sma', params: { period: '20' }, slot: 2 }, // no es número
      { id: 'sma-4', kind: 'sma', params: {}, slot: 2 }, // falta el parámetro
      { id: 'sma-5', kind: 'sma', params: null, slot: 2 },
      { id: 'sma-6', kind: 'sma', params: [20], slot: 2 },
      { id: 'macd-2', kind: 'macd', params: { fast: 30, slow: 10, signal: 9 }, slot: 2 }, // rápida >= lenta
      { id: 'ema 1', kind: 'ema', params: { period: 20 }, slot: 2 }, // id inválido
      { id: 'ema-1', kind: 'ema', params: { period: 20 }, slot: -1 },
      { id: 'ema-1', kind: 'ema', params: { period: 20 }, slot: 99 },
      { id: 'ema-1', kind: 'ema', params: { period: 20 }, slot: 1.5 },
      { kind: 'ema', params: { period: 20 }, slot: 2 }, // sin id
      valid[1],
    ];

    expect(parseIndicators(items)).toEqual(valid);
  });

  it('descarta ids y colores repetidos', () => {
    const items = [
      valid[0],
      { id: 'sma-1', kind: 'ema', params: { period: 20 }, slot: 5 }, // id repetido
      { id: 'ema-1', kind: 'ema', params: { period: 20 }, slot: 0 }, // color repetido
    ];
    expect(parseIndicators(items)).toEqual([valid[0]]);
  });

  it('descarta los parámetros desconocidos de un elemento válido', () => {
    const [item] = parseIndicators([
      { id: 'sma-1', kind: 'sma', params: { period: 50, hack: 1 }, slot: 0 },
    ]);
    expect(item?.params).toEqual({ period: 50 });
  });

  it('aplica los máximos: lo que sobra se descarta', () => {
    const overlays = Array.from({ length: 10 }, (_, i) => ({
      id: `sma-${i + 1}`,
      kind: 'sma',
      params: { period: 5 + i },
      slot: i,
    }));
    const parsedOverlays = parseIndicators(overlays);
    expect(countOverlays(parsedOverlays)).toBe(MAX_OVERLAYS);
    expect(parsedOverlays.map((i) => i.id)).toEqual(overlays.slice(0, 8).map((i) => i.id));

    const panels = (['rsi', 'macd', 'atr', 'obv', 'cci', 'roc'] as const).map((kind, i) => ({
      id: `${kind}-1`,
      kind,
      params: defaultParams(kind),
      slot: i,
    }));
    const parsedPanels = parseIndicators(panels);
    expect(countPanels(parsedPanels)).toBe(MAX_PANELS);
    expect(parsedPanels.map((i) => i.kind)).toEqual(['rsi', 'macd', 'atr', 'obv']);
  });

  it('todos los tipos con sus valores por defecto son válidos', () => {
    const all = INDICATOR_KINDS.map((kind, slot) => ({
      id: `${kind}-1`,
      kind,
      params: defaultParams(kind),
      slot,
    }));
    // Hay más de 12 tipos: se quedan los que caben dentro de los máximos.
    const parsed = parseIndicators(all);
    expect(parsed).toHaveLength(OVERLAY_KINDS.length + MAX_PANELS);
  });
});
