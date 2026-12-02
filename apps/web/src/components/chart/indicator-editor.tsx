'use client';

import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { DEFINITIONS, indicatorName, validateParams } from './lib/indicators/definitions';
import type { IndicatorInstance, IndicatorParams } from './lib/indicators/types';

export interface IndicatorEditorProps {
  instance: IndicatorInstance;
  /** Se llama con los parámetros ya validados. */
  onApply: (params: IndicatorParams) => void;
  onCancel: () => void;
}

/**
 * Diálogo (no modal) para editar los parámetros de un indicador. Al abrirse el foco va al primer
 * campo; Escape o "Cancelar" lo cierran sin cambios. Valida al aplicar (y después, al escribir):
 * cada campo con error lo dice en español y queda marcado con `aria-invalid`.
 */
export function IndicatorEditor({ instance, onApply, onCancel }: IndicatorEditorProps) {
  const definition = DEFINITIONS[instance.kind];
  const titleId = useId();
  const firstRef = useRef<HTMLInputElement>(null);
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      definition.params.map((spec) => [
        spec.key,
        String(instance.params[spec.key] ?? spec.default),
      ]),
    ),
  );
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    firstRef.current?.focus();
    firstRef.current?.select();
  }, []);

  // Un campo vacío o con texto no es un número: `Number('')` sería 0, y eso se cuela.
  const parse = (text: string | undefined): number =>
    text === undefined || text.trim() === '' ? Number.NaN : Number(text);
  const validation = validateParams(
    instance.kind,
    Object.fromEntries(definition.params.map((spec) => [spec.key, parse(fields[spec.key])])),
  );
  const errors = submitted && !validation.ok ? validation.errors : {};

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (validation.ok) onApply(validation.params);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      onKeyDown={onKeyDown}
      className="rounded-lg border bg-surface p-3 shadow-sm"
    >
      <h3 id={titleId} className="mb-2 text-sm font-semibold">
        Editar {indicatorName(instance)}
      </h3>
      <form onSubmit={onSubmit} noValidate className="flex flex-wrap items-start gap-x-4 gap-y-3">
        {definition.params.map((spec, position) => {
          const error = errors[spec.key];
          const inputId = `${titleId}-${spec.key}`;
          return (
            <div key={spec.key} className="flex w-36 flex-col gap-1">
              <label htmlFor={inputId} className="text-xs text-muted-foreground">
                {spec.label}
              </label>
              <input
                id={inputId}
                ref={position === 0 ? firstRef : undefined}
                type="number"
                inputMode={spec.integer ? 'numeric' : 'decimal'}
                min={spec.min}
                max={spec.max}
                step={spec.step}
                value={fields[spec.key] ?? ''}
                onChange={(event) =>
                  setFields((current) => ({ ...current, [spec.key]: event.target.value }))
                }
                aria-invalid={error ? 'true' : undefined}
                aria-describedby={error ? `${inputId}-error` : undefined}
                className="tabular h-9 rounded-md border bg-surface px-2 text-sm aria-[invalid=true]:border-negative sm:h-8"
              />
              {error && (
                <p id={`${inputId}-error`} className="text-xs text-negative">
                  {error}
                </p>
              )}
            </div>
          );
        })}
        <div className="flex items-end gap-2 self-end">
          <button
            type="submit"
            className="inline-flex h-9 cursor-pointer items-center rounded-md bg-accent px-3 text-sm font-medium text-accent-foreground hover:opacity-90 sm:h-8"
          >
            Aplicar
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-9 cursor-pointer items-center rounded-md border px-3 text-sm hover:bg-surface-muted sm:h-8"
          >
            Cancelar
          </button>
        </div>
      </form>
    </div>
  );
}
