import type { AlertCondition, AlertStatus } from '@invertir/shared';
import { describe, expect, it } from 'vitest';

import { needsObservation, observationFits, planUpdate, type UpdatePlan } from './alert-plan';

const above200: AlertCondition = { kind: 'price', direction: 'above', threshold: '200' };
const above300: AlertCondition = { kind: 'price', direction: 'above', threshold: '300' };

const current = (status: AlertStatus) => ({ status, condition: above200 });

describe('planUpdate', () => {
  it('pausar no reevalúa', () => {
    expect(planUpdate(current('active'), { status: 'paused' })).toEqual({
      status: 'paused',
      condition: above200,
      restart: false,
    });
  });

  it.each(['paused', 'triggered'] as const)('reactivar una %s la reevalúa desde cero', (status) => {
    expect(planUpdate(current(status), { status: 'active' })).toEqual({
      status: 'active',
      condition: above200,
      restart: true,
    });
  });

  it('pedir "active" en una que ya está activa no cambia nada', () => {
    expect(planUpdate(current('active'), { status: 'active' }).restart).toBe(false);
  });

  it('cambiar la condición reevalúa y conserva el estado (activa o pausada)', () => {
    expect(planUpdate(current('active'), { condition: above300 })).toEqual({
      status: 'active',
      condition: above300,
      restart: true,
    });
    expect(planUpdate(current('paused'), { condition: above300 })).toEqual({
      status: 'paused',
      condition: above300,
      restart: true,
    });
  });

  it('cambiar la condición de una disparada la reactiva', () => {
    expect(planUpdate(current('triggered'), { condition: above300 })).toEqual({
      status: 'active',
      condition: above300,
      restart: true,
    });
  });

  it('el estado que se pide manda: pausar una disparada con otra condición la deja pausada', () => {
    expect(planUpdate(current('triggered'), { condition: above300, status: 'paused' })).toEqual({
      status: 'paused',
      condition: above300,
      restart: true,
    });
  });

  it('solo la nota no reevalúa ni cambia el estado, ni siquiera en una disparada', () => {
    for (const status of ['active', 'paused', 'triggered'] as const) {
      expect(planUpdate(current(status), { note: 'x' })).toEqual({
        status,
        condition: above200,
        restart: false,
      });
    }
  });
});

describe('needsObservation', () => {
  const plan = (overrides: Partial<UpdatePlan>): UpdatePlan => ({
    status: 'active',
    condition: above200,
    restart: true,
    ...overrides,
  });

  it('solo si queda activa y se reevalúa', () => {
    expect(needsObservation(plan({}))).toBe(true);
    expect(needsObservation(plan({ restart: false }))).toBe(false);
    expect(needsObservation(plan({ status: 'paused' }))).toBe(false);
    expect(needsObservation(plan({ status: 'triggered' }))).toBe(false);
  });
});

describe('observationFits', () => {
  const plan = (overrides: Partial<UpdatePlan> = {}): UpdatePlan => ({
    status: 'active',
    condition: above200,
    restart: true,
    ...overrides,
  });

  it('un plan que no necesita observación siempre encaja, se haya observado algo o no', () => {
    expect(observationFits(null, plan({ restart: false }))).toBe(true);
    expect(observationFits(above300, plan({ restart: false }))).toBe(true);
    expect(observationFits(null, plan({ status: 'paused' }))).toBe(true);
    expect(observationFits(null, plan({ status: 'triggered' }))).toBe(true);
  });

  it('uno que sí la necesita encaja si se observó la misma condición (aunque sea otro objeto)', () => {
    expect(observationFits({ ...above200 }, plan())).toBe(true);
  });

  it('uno que sí la necesita no encaja si no se observó nada', () => {
    expect(observationFits(null, plan())).toBe(false);
  });

  it.each([
    ['otro umbral', above300],
    ['otra dirección', { ...above200, direction: 'below' } as AlertCondition],
    ['otro tipo', { kind: 'rsi', direction: 'above', threshold: '200' } as AlertCondition],
    ['una media', { kind: 'sma', direction: 'above', period: 20 } as AlertCondition],
  ])('no encaja si se observó otra condición (%s)', (_name, observed) => {
    expect(observationFits(observed, plan())).toBe(false);
  });

  it('distingue medias de distinto periodo', () => {
    const sma20: AlertCondition = { kind: 'sma', direction: 'above', period: 20 };
    const sma50: AlertCondition = { kind: 'sma', direction: 'above', period: 50 };
    expect(observationFits(sma20, plan({ condition: sma50 }))).toBe(false);
    expect(observationFits(sma20, plan({ condition: { ...sma20 } }))).toBe(true);
  });
});
