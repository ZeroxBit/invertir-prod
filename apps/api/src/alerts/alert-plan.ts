import type { AlertCondition, AlertStatus } from '@invertir/shared';

import type { AlertChanges } from './alert-input';

/** Lo que `PATCH /alerts/:id` hará con una alerta, decidido a partir de su estado y de los cambios. */
export interface UpdatePlan {
  /** Estado en el que queda. */
  status: AlertStatus;
  /** Condición con la que queda (la nueva o, si no cambia, la que tenía). */
  condition: AlertCondition;
  /** `true` si hay que reevaluarla desde cero: cambia su condición o pasa de pausada o disparada a activa. */
  restart: boolean;
}

/**
 * Decide qué pasa al cambiar una alerta:
 * - cambiar su condición la reevalúa desde cero y reactiva una disparada;
 * - pasar a `active` desde `paused` o `triggered` también la reevalúa;
 * - pausarla, cambiar solo la nota o pedir `active` en una que ya lo está no la reevalúa.
 */
export function planUpdate(
  current: { status: AlertStatus; condition: AlertCondition },
  changes: AlertChanges,
): UpdatePlan {
  const conditionChanged = changes.condition !== undefined;
  const reactivated = changes.status === 'active' && current.status !== 'active';
  const status: AlertStatus =
    changes.status ??
    (conditionChanged && current.status === 'triggered' ? 'active' : current.status);
  return {
    status,
    condition: changes.condition ?? current.condition,
    restart: conditionChanged || reactivated,
  };
}

/** Texto que identifica una condición (para comparar dos planes). */
function conditionKey(condition: AlertCondition): string {
  const threshold = condition.kind === 'sma' ? '' : condition.threshold;
  const period = condition.kind === 'sma' ? condition.period : '';
  return `${condition.kind}|${condition.direction}|${threshold}|${period}`;
}

/**
 * ¿Sirve una observación hecha para `observedFor` (la condición con la que se observó, o `null` si no
 * se observó nada) al guardar el plan `locked`, calculado dentro del lock con la alerta tal como está
 * ahora? Si el plan no necesita observación, siempre. Si la necesita, solo si se observó la misma
 * condición: otra petición pudo cambiarla o reactivar la alerta mientras tanto.
 */
export function observationFits(observedFor: AlertCondition | null, locked: UpdatePlan): boolean {
  if (!needsObservation(locked)) return true;
  return observedFor !== null && conditionKey(observedFor) === conditionKey(locked.condition);
}

/** ¿Hay que observar la alerta al guardar este plan? Solo si queda activa y se reevalúa. */
export function needsObservation(plan: UpdatePlan): boolean {
  return plan.restart && plan.status === 'active';
}
