'use client';

import type { AlertPreview, CreateAlertPayload } from '@invertir/shared';
import { useEffect, useState } from 'react';
import { isAbortError } from '@/lib/api';
import { previewAlert } from '@/lib/alerts/api';
import { describeAlertError } from '@/lib/alerts/errors';

/** Espera tras el último cambio del formulario antes de pedir la vista previa. */
export const PREVIEW_DELAY_MS = 400;

/** Estado de la vista previa de una alerta. */
export type PreviewState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; preview: AlertPreview }
  | { status: 'error'; message: string };

const IDLE: PreviewState = { status: 'idle' };
const LOADING: PreviewState = { status: 'loading' };

/**
 * Vista previa de una alerta (`POST /alerts/preview`): valor actual y si la condición ya se cumple.
 *
 * - Se pide con retardo ({@link PREVIEW_DELAY_MS}) tras el último cambio: no se lanza una petición
 *   por cada tecla.
 * - Cada cambio CANCELA la petición anterior (`AbortController`), así que una respuesta tardía de una
 *   condición vieja nunca pisa a la actual.
 * - Con `request` en `null` (todavía no hay instrumento) no pide nada.
 * - Dos `request` con el mismo contenido son la misma petición: no hace falta memoizarla (el
 *   efecto depende del contenido, no de la identidad del objeto).
 */
export function useAlertPreview(request: CreateAlertPayload | null): PreviewState {
  const [result, setResult] = useState<{ key: string; state: PreviewState } | null>(null);
  const key = request ? JSON.stringify(request) : null;

  useEffect(() => {
    if (key === null) return;
    const payload = JSON.parse(key) as CreateAlertPayload;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      previewAlert(payload, { signal: controller.signal, cache: 'no-store' }).then(
        (preview) => setResult({ key, state: { status: 'ready', preview } }),
        (error: unknown) => {
          if (controller.signal.aborted || isAbortError(error)) return;
          setResult({ key, state: { status: 'error', message: describeAlertError(error) } });
        },
      );
    }, PREVIEW_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key]);

  if (key === null) return IDLE;
  return result?.key === key ? result.state : LOADING;
}
