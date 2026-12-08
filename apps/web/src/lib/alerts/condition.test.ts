import { describe, expect, it } from 'vitest';
import {
  buildCondition,
  conditionToForm,
  parseThreshold,
  probeCondition,
  sameCondition,
  suggestDirection,
  DEFAULT_FORM_VALUES,
  type AlertFormValues,
} from './condition';

function form(overrides: Partial<AlertFormValues>): AlertFormValues {
  return { ...DEFAULT_FORM_VALUES, ...overrides };
}

describe('buildCondition por tipo', () => {
  it('precio: el umbral viaja como texto, con punto decimal', () => {
    expect(buildCondition(form({ kind: 'price', thresholdText: '200,5' }))).toEqual({
      ok: true,
      condition: { kind: 'price', direction: 'above', threshold: '200.5' },
    });
    expect(
      buildCondition(form({ kind: 'price', direction: 'below', thresholdText: '0.0001' })),
    ).toEqual({
      ok: true,
      condition: { kind: 'price', direction: 'below', threshold: '0.0001' },
    });
  });

  it('precio: cero y negativos no valen', () => {
    for (const text of ['0', '-5']) {
      const built = buildCondition(form({ kind: 'price', thresholdText: text }));
      expect(built.ok).toBe(false);
    }
  });

  it('cambio %: el usuario escribe un positivo y el signo lo pone la dirección', () => {
    expect(
      buildCondition(form({ kind: 'change_percent', direction: 'above', thresholdText: '3' })),
    ).toEqual({
      ok: true,
      condition: { kind: 'change_percent', direction: 'above', threshold: '3' },
    });
    expect(
      buildCondition(form({ kind: 'change_percent', direction: 'below', thresholdText: '2,5' })),
    ).toEqual({
      ok: true,
      condition: { kind: 'change_percent', direction: 'below', threshold: '-2.5' },
    });
  });

  it('cambio %: un número negativo o cero se rechaza con una pista', () => {
    const negative = buildCondition(form({ kind: 'change_percent', thresholdText: '-3' }));
    expect(negative.ok).toBe(false);
    if (!negative.ok) expect(negative.message).toContain('Baja');
    expect(buildCondition(form({ kind: 'change_percent', thresholdText: '0' })).ok).toBe(false);
  });

  it('RSI: entre 0 y 100 sin incluirlos', () => {
    expect(buildCondition(form({ kind: 'rsi', thresholdText: '30' })).ok).toBe(true);
    for (const text of ['0', '100', '120', '-1']) {
      expect(buildCondition(form({ kind: 'rsi', thresholdText: text })).ok).toBe(false);
    }
  });

  it('media móvil: no necesita umbral y lleva el periodo', () => {
    expect(buildCondition(form({ kind: 'sma', direction: 'below', period: 200 }))).toEqual({
      ok: true,
      condition: { kind: 'sma', direction: 'below', period: 200 },
    });
  });

  it('propaga el error de lectura (vacío y ambiguo)', () => {
    const empty = buildCondition(form({ thresholdText: '' }));
    expect(empty).toMatchObject({ ok: false, reason: 'empty' });
    const ambiguous = buildCondition(form({ thresholdText: '1,234' }));
    expect(ambiguous).toMatchObject({ ok: false, reason: 'ambiguous' });
  });
});

describe('umbral escrito a mano', () => {
  it('quita los ceros de más y no acepta el signo +', () => {
    expect(buildCondition(form({ thresholdText: '200.50' }))).toMatchObject({
      ok: true,
      condition: { threshold: '200.5' },
    });
    expect(buildCondition(form({ thresholdText: '+3' }))).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
  });

  it('respeta los límites: 12 cifras enteras y 8 decimales', () => {
    expect(parseThreshold('123456789012.12345678')).toMatchObject({ ok: true });
    expect(parseThreshold('1234567890123')).toMatchObject({ ok: false, code: 'too-large' });
    expect(parseThreshold('1.123456789')).toMatchObject({ ok: false, code: 'too-many-decimals' });
    expect(buildCondition(form({ thresholdText: '1.123456789' }))).toMatchObject({
      ok: false,
      reason: 'invalid',
      message: 'Máximo 8 decimales',
    });
  });

  it('un negativo explica según el tipo qué se espera', () => {
    const message = (kind: AlertFormValues['kind']) => {
      const built = buildCondition(form({ kind, thresholdText: '-3' }));
      return built.ok ? null : built.message;
    };
    expect(message('price')).toBe('El precio debe ser mayor que cero.');
    expect(message('change_percent')).toContain('Baja');
    expect(message('rsi')).toBe('El RSI va de 0 a 100, sin incluir esos extremos.');
  });
});

describe('probeCondition', () => {
  it('da una condición válida por tipo solo para pedir el valor actual', () => {
    expect(probeCondition('price')).toEqual({ kind: 'price', direction: 'above', threshold: '1' });
    expect(probeCondition('change_percent')).toEqual({
      kind: 'change_percent',
      direction: 'above',
      threshold: '1',
    });
    expect(probeCondition('rsi')).toEqual({ kind: 'rsi', direction: 'above', threshold: '50' });
  });

  it('su umbral pasa las mismas reglas que lo que escribe el usuario', () => {
    for (const kind of ['price', 'change_percent', 'rsi'] as const) {
      const probe = probeCondition(kind);
      if (probe.kind === 'sma') throw new Error('no debería ser sma');
      expect(buildCondition(form({ kind, thresholdText: probe.threshold })).ok).toBe(true);
    }
  });
});

describe('conditionToForm', () => {
  it('devuelve el cambio % sin signo y los ceros de más recortados', () => {
    expect(
      conditionToForm({ kind: 'change_percent', direction: 'below', threshold: '-3.00000000' }),
    ).toMatchObject({ kind: 'change_percent', direction: 'below', thresholdText: '3' });
    expect(
      conditionToForm({ kind: 'price', direction: 'above', threshold: '200.50000000' }),
    ).toMatchObject({ kind: 'price', thresholdText: '200.5' });
  });

  it('una media móvil conserva su periodo', () => {
    expect(conditionToForm({ kind: 'sma', direction: 'above', period: 100 })).toMatchObject({
      kind: 'sma',
      period: 100,
    });
  });

  it('ida y vuelta: lo que se construye se recupera', () => {
    const values = form({ kind: 'change_percent', direction: 'below', thresholdText: '4.5' });
    const built = buildCondition(values);
    expect(built.ok && conditionToForm(built.condition)).toMatchObject(values);
  });
});

describe('sameCondition', () => {
  it('compara el umbral por su valor y no por cómo está escrito', () => {
    expect(
      sameCondition(
        { kind: 'price', direction: 'above', threshold: '200.00' },
        { kind: 'price', direction: 'above', threshold: '200' },
      ),
    ).toBe(true);
  });

  it('distingue tipo, dirección, umbral y periodo', () => {
    const base = { kind: 'price', direction: 'above', threshold: '200' } as const;
    expect(sameCondition(base, { ...base, direction: 'below' })).toBe(false);
    expect(sameCondition(base, { ...base, threshold: '201' })).toBe(false);
    expect(sameCondition(base, { kind: 'rsi', direction: 'above', threshold: '200' })).toBe(false);
    expect(
      sameCondition(
        { kind: 'sma', direction: 'above', period: 20 },
        { kind: 'sma', direction: 'above', period: 50 },
      ),
    ).toBe(false);
    expect(sameCondition(base, { kind: 'sma', direction: 'above', period: 20 })).toBe(false);
  });
});

describe('suggestDirection', () => {
  it('precio y RSI: por encima si el valor actual está por debajo del umbral, y al revés', () => {
    expect(suggestDirection('price', 190, 200)).toBe('above');
    expect(suggestDirection('price', 210, 200)).toBe('below');
    expect(suggestDirection('rsi', 45, 70)).toBe('above');
    expect(suggestDirection('rsi', 45, 30)).toBe('below');
  });

  it('sin sugerencia con valores iguales, sin dato u otros tipos', () => {
    expect(suggestDirection('price', 200, 200)).toBeNull();
    expect(suggestDirection('price', null, 200)).toBeNull();
    expect(suggestDirection('price', 190, undefined)).toBeNull();
    expect(suggestDirection('price', Number.NaN, 200)).toBeNull();
    expect(suggestDirection('change_percent', 1, 3)).toBeNull();
    expect(suggestDirection('sma', 1, 3)).toBeNull();
  });
});
