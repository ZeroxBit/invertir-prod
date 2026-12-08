import type { AlertCondition } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import {
  evaluateAlert,
  initialArming,
  observeAlert,
  type AlertObservation,
  type AlertArming,
} from '../src';

const CONDITIONS: Record<string, AlertCondition> = {
  price: { kind: 'price', direction: 'above', threshold: '200' },
  rsi: { kind: 'rsi', direction: 'below', threshold: '30' },
  sma: { kind: 'sma', direction: 'above', period: 50 },
  change_percent: { kind: 'change_percent', direction: 'above', threshold: '3' },
};

const MET: AlertObservation = { value: 210, reference: null, met: true };
const NOT_MET: AlertObservation = { value: 190, reference: null, met: false };

const TODAY = '2026-12-07';
const YESTERDAY = '2026-12-04';

describe('initialArming', () => {
  describe.each(Object.entries(CONDITIONS))('%s', (name, condition) => {
    it('sin observación (todavía no hay datos): armada', () => {
      expect(initialArming(condition, null, TODAY)).toEqual({
        armed: true,
        armedAfterSession: null,
      });
    });

    it('si la condición no se cumple: armada', () => {
      expect(initialArming(condition, NOT_MET, TODAY)).toEqual({
        armed: true,
        armedAfterSession: null,
      });
    });

    it('si la condición ya se cumple: en espera', () => {
      expect(initialArming(condition, MET, TODAY)).toEqual({
        armed: false,
        // solo el cambio % recuerda la sesión: se rearma solo en la siguiente
        armedAfterSession: name === 'change_percent' ? TODAY : null,
      });
    });
  });
});

describe('evaluateAlert: transiciones', () => {
  interface Row {
    name: string;
    state: AlertArming;
    observation: AlertObservation | null;
    sessionDate: string;
    expected: AlertArming & { trigger: boolean };
  }
  const armed: AlertArming = { armed: true, armedAfterSession: null };
  const waiting: AlertArming = { armed: false, armedAfterSession: null };

  // Comunes a todos los tipos de alerta
  const common: Row[] = [
    {
      name: 'armada y se cumple: se dispara',
      state: armed,
      observation: MET,
      sessionDate: TODAY,
      expected: { armed: true, armedAfterSession: null, trigger: true },
    },
    {
      name: 'armada y no se cumple: sigue armada',
      state: armed,
      observation: NOT_MET,
      sessionDate: TODAY,
      expected: { armed: true, armedAfterSession: null, trigger: false },
    },
    {
      name: 'armada y sin observación: sin cambios',
      state: armed,
      observation: null,
      sessionDate: TODAY,
      expected: { armed: true, armedAfterSession: null, trigger: false },
    },
    {
      name: 'en espera y no se cumple: se arma',
      state: waiting,
      observation: NOT_MET,
      sessionDate: TODAY,
      expected: { armed: true, armedAfterSession: null, trigger: false },
    },
    {
      name: 'en espera y se sigue cumpliendo: sigue en espera, sin disparo',
      state: waiting,
      observation: MET,
      sessionDate: TODAY,
      expected: { armed: false, armedAfterSession: null, trigger: false },
    },
    {
      name: 'en espera y sin observación: sin cambios',
      state: waiting,
      observation: null,
      sessionDate: TODAY,
      expected: { armed: false, armedAfterSession: null, trigger: false },
    },
  ];

  describe.each(['price', 'rsi', 'sma'] as const)('%s', (name) => {
    it.each(common)('$name', ({ state, observation, sessionDate, expected }) => {
      expect(
        evaluateAlert({ condition: CONDITIONS[name]!, ...state }, observation, sessionDate),
      ).toEqual(expected);
    });

    it('en espera, una sesión posterior no la dispara (el salto de sesión es solo del cambio %)', () => {
      // aunque el estado traiga una sesión (no debería), un precio que sigue cumpliéndose no la rearma
      expect(
        evaluateAlert(
          { condition: CONDITIONS[name]!, armed: false, armedAfterSession: YESTERDAY },
          MET,
          TODAY,
        ),
      ).toEqual({ armed: false, armedAfterSession: YESTERDAY, trigger: false });
    });
  });

  describe('change_percent', () => {
    const condition = CONDITIONS['change_percent']!;
    const rows: Row[] = [
      ...common,
      {
        name: 'en espera desde ayer y se cumple en una sesión posterior: se arma y se dispara',
        state: { armed: false, armedAfterSession: YESTERDAY },
        observation: MET,
        sessionDate: TODAY,
        expected: { armed: true, armedAfterSession: null, trigger: true },
      },
      {
        name: 'en espera desde hoy y se cumple en la misma sesión: sigue en espera',
        state: { armed: false, armedAfterSession: TODAY },
        observation: MET,
        sessionDate: TODAY,
        expected: { armed: false, armedAfterSession: TODAY, trigger: false },
      },
      {
        name: 'en espera desde hoy y llega una cotización de una sesión anterior (vieja): sigue en espera',
        state: { armed: false, armedAfterSession: TODAY },
        observation: MET,
        sessionDate: YESTERDAY,
        expected: { armed: false, armedAfterSession: TODAY, trigger: false },
      },
      {
        name: 'en espera desde ayer y en una sesión posterior no se cumple: se arma sin disparar',
        state: { armed: false, armedAfterSession: YESTERDAY },
        observation: NOT_MET,
        sessionDate: TODAY,
        expected: { armed: true, armedAfterSession: null, trigger: false },
      },
      {
        name: 'en espera desde hoy y la misma sesión ya no se cumple: se arma (cruzó de vuelta)',
        state: { armed: false, armedAfterSession: TODAY },
        observation: NOT_MET,
        sessionDate: TODAY,
        expected: { armed: true, armedAfterSession: null, trigger: false },
      },
      {
        name: 'en espera desde ayer y sin observación en una sesión posterior: sin cambios',
        state: { armed: false, armedAfterSession: YESTERDAY },
        observation: null,
        sessionDate: TODAY,
        expected: { armed: false, armedAfterSession: YESTERDAY, trigger: false },
      },
      {
        name: 'en espera sin sesión guardada (estado incoherente): sigue en espera, no dispara',
        state: { armed: false, armedAfterSession: null },
        observation: MET,
        sessionDate: TODAY,
        expected: { armed: false, armedAfterSession: null, trigger: false },
      },
    ];

    it.each(rows)('$name', ({ state, observation, sessionDate, expected }) => {
      expect(evaluateAlert({ condition, ...state }, observation, sessionDate)).toEqual(expected);
    });
  });

  it('no modifica el estado de entrada', () => {
    const alert = Object.freeze({
      condition: CONDITIONS['change_percent']!,
      armed: false,
      armedAfterSession: YESTERDAY,
    });
    expect(evaluateAlert(alert, MET, TODAY).trigger).toBe(true);
    expect(alert.armed).toBe(false);
    expect(alert.armedAfterSession).toBe(YESTERDAY);
  });
});

describe('ciclos completos (creación, espera, disparo)', () => {
  const quoteAt = (price: number, changePercent: number, sessionDate: string) => ({
    price,
    changePercent,
    sessionDate,
    closes: [],
  });

  it('precio que ya se cumple al crearla: espera, se arma al bajar y se dispara al volver a subir', () => {
    const condition: AlertCondition = { kind: 'price', direction: 'above', threshold: '200' };
    let state = initialArming(condition, observeAlert(condition, quoteAt(205, 0, TODAY)), TODAY);
    expect(state).toEqual({ armed: false, armedAfterSession: null });

    // sigue por encima: no pasa nada
    let result = evaluateAlert(
      { condition, ...state },
      observeAlert(condition, quoteAt(207, 0, TODAY)),
      TODAY,
    );
    expect(result.trigger).toBe(false);
    state = result;

    // baja del umbral: se arma
    result = evaluateAlert(
      { condition, ...state },
      observeAlert(condition, quoteAt(195, 0, TODAY)),
      TODAY,
    );
    expect(result).toEqual({ armed: true, armedAfterSession: null, trigger: false });
    state = result;

    // vuelve a cruzar: se dispara
    result = evaluateAlert(
      { condition, ...state },
      observeAlert(condition, quoteAt(201, 0, TODAY)),
      TODAY,
    );
    expect(result.trigger).toBe(true);
  });

  it('cambio % que ya se cumple al crearla: se rearma sola en la sesión siguiente y se dispara', () => {
    const condition: AlertCondition = {
      kind: 'change_percent',
      direction: 'above',
      threshold: '3',
    };
    let state = initialArming(
      condition,
      observeAlert(condition, quoteAt(100, 4, YESTERDAY)),
      YESTERDAY,
    );
    expect(state).toEqual({ armed: false, armedAfterSession: YESTERDAY });

    // el mismo día sigue en +4 %: nada
    let result = evaluateAlert(
      { condition, ...state },
      observeAlert(condition, quoteAt(101, 4.5, YESTERDAY)),
      YESTERDAY,
    );
    expect(result.trigger).toBe(false);
    state = result;

    // al día siguiente vuelve a estar por encima: se dispara
    result = evaluateAlert(
      { condition, ...state },
      observeAlert(condition, quoteAt(104, 3.2, TODAY)),
      TODAY,
    );
    expect(result).toEqual({ armed: true, armedAfterSession: null, trigger: true });
  });

  it('sin datos al crearla: la primera observación que cumple la deja en espera y no dispara; la segunda sí', () => {
    const condition: AlertCondition = { kind: 'rsi', direction: 'above', threshold: '70' };
    const state = initialArming(condition, observeAlert(condition, quoteAt(100, 0, TODAY)), TODAY);
    expect(state).toEqual({ armed: true, armedAfterSession: null });

    // primera observación (nunca observada) y ya cumplida: en espera, sin disparo
    const first = evaluateAlert(
      { condition, ...state, neverObserved: true },
      { value: 75, reference: null, met: true },
      TODAY,
    );
    expect(first).toEqual({ armed: false, armedAfterSession: null, trigger: false });

    // baja de 70: se arma; y al volver a cruzar, dispara
    const second = evaluateAlert(
      { condition, ...first },
      { value: 60, reference: null, met: false },
      TODAY,
    );
    expect(second).toEqual({ armed: true, armedAfterSession: null, trigger: false });
    expect(
      evaluateAlert({ condition, ...second }, { value: 72, reference: null, met: true }, TODAY)
        .trigger,
    ).toBe(true);
  });
});

describe('evaluateAlert: alerta nunca observada (primera observación)', () => {
  const never = { armed: true, armedAfterSession: null, neverObserved: true } as const;

  describe.each(Object.entries(CONDITIONS))('%s', (name, condition) => {
    it('no se cumple: queda armada y no dispara', () => {
      expect(evaluateAlert({ condition, ...never }, NOT_MET, TODAY)).toEqual({
        armed: true,
        armedAfterSession: null,
        trigger: false,
      });
    });

    it('ya se cumple: queda en espera y NO dispara', () => {
      expect(evaluateAlert({ condition, ...never }, MET, TODAY)).toEqual({
        armed: false,
        // solo el cambio % recuerda la sesión de esa primera cotización
        armedAfterSession: name === 'change_percent' ? TODAY : null,
        trigger: false,
      });
    });

    it('da lo mismo que initialArming con esa observación', () => {
      for (const observation of [MET, NOT_MET]) {
        const { trigger, ...arming } = evaluateAlert({ condition, ...never }, observation, TODAY);
        expect(trigger).toBe(false);
        expect(arming).toEqual(initialArming(condition, observation, TODAY));
      }
    });

    it('sin observación: sigue sin observar y sin cambios', () => {
      expect(evaluateAlert({ condition, ...never }, null, TODAY)).toEqual({
        armed: true,
        armedAfterSession: null,
        trigger: false,
      });
    });

    it('con una observación previa (neverObserved omitido o false) sí dispara', () => {
      const armed = { armed: true, armedAfterSession: null };
      expect(evaluateAlert({ condition, ...armed }, MET, TODAY).trigger).toBe(true);
      expect(evaluateAlert({ condition, ...armed, neverObserved: false }, MET, TODAY).trigger).toBe(
        true,
      );
    });
  });

  it('cambio %: en espera hasta la sesión siguiente a la de la primera cotización, y entonces dispara', () => {
    const condition = CONDITIONS['change_percent']!;
    const first = evaluateAlert({ condition, ...never }, MET, YESTERDAY);
    expect(first).toEqual({ armed: false, armedAfterSession: YESTERDAY, trigger: false });

    const sameSession = evaluateAlert({ condition, ...first }, MET, YESTERDAY);
    expect(sameSession.trigger).toBe(false);

    expect(evaluateAlert({ condition, ...first }, MET, TODAY)).toEqual({
      armed: true,
      armedAfterSession: null,
      trigger: true,
    });
  });

  it('no modifica el estado de entrada', () => {
    const alert = Object.freeze({ condition: CONDITIONS['price']!, ...never });
    evaluateAlert(alert, MET, TODAY);
    expect(alert).toEqual({ condition: CONDITIONS['price'], ...never });
  });
});
