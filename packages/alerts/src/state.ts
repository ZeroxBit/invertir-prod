import type { AlertCondition } from '@invertir/shared';

import type { AlertArming, AlertObservation } from './types';

/** Lo que el evaluador necesita saber de una alerta. */
export interface AlertEvaluationInput extends AlertArming {
  /** Condición de la alerta. */
  condition: AlertCondition;
}

/** Resultado de evaluar una alerta: su nuevo estado de armado y si se dispara. */
export interface AlertEvaluation extends AlertArming {
  /** `true` si la alerta se dispara con esta observación. */
  trigger: boolean;
}

/**
 * Estado de armado de una alerta al crearla o reactivarla:
 * - sin observación (no hay datos todavía): armada;
 * - la condición no se cumple: armada;
 * - la condición ya se cumple: en espera (`armed: false`) hasta que deje de cumplirse; en las de cambio
 *   % se rearma sola en la sesión siguiente, así que se guarda la sesión actual en `armedAfterSession`.
 *
 * @param sessionDate Fecha de la sesión de la cotización (`YYYY-MM-DD`).
 */
export function initialArming(
  condition: AlertCondition,
  observation: AlertObservation | null,
  sessionDate: string,
): AlertArming {
  if (observation === null || !observation.met) return { armed: true, armedAfterSession: null };
  return {
    armed: false,
    armedAfterSession: condition.kind === 'change_percent' ? sessionDate : null,
  };
}

/**
 * Evalúa una alerta con una observación nueva (la máquina de estados):
 *
 * - Sin observación: nada cambia.
 * - Armada y la condición se cumple: se dispara (`trigger`). El estado de armado no cambia: la alerta
 *   pasa a `triggered` y no se vuelve a evaluar hasta que se reactive.
 * - Armada y no se cumple: nada cambia.
 * - En espera y no se cumple: se arma.
 * - En espera y se cumple: sigue igual, salvo en las de cambio % si la sesión es posterior a
 *   `armedAfterSession`: es otro día, así que se arma y se dispara.
 *
 * @param sessionDate Fecha de la sesión de la cotización (`YYYY-MM-DD`).
 */
export function evaluateAlert(
  alert: AlertEvaluationInput,
  observation: AlertObservation | null,
  sessionDate: string,
): AlertEvaluation {
  const { condition, armed, armedAfterSession } = alert;
  if (observation === null) return { armed, armedAfterSession, trigger: false };

  if (armed) {
    return { armed, armedAfterSession, trigger: observation.met };
  }
  if (!observation.met) {
    return { armed: true, armedAfterSession: null, trigger: false };
  }
  if (
    condition.kind === 'change_percent' &&
    armedAfterSession !== null &&
    sessionDate > armedAfterSession
  ) {
    return { armed: true, armedAfterSession: null, trigger: true };
  }
  return { armed, armedAfterSession, trigger: false };
}
