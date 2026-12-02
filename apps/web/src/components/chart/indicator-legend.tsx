'use client';

import type { Timeframe } from '@invertir/shared';
import { useEffect, useRef, useState } from 'react';
import type { IndicatorReadout } from './indicator-layer';
import { IndicatorEditor } from './indicator-editor';
import {
  DEFINITIONS,
  formatIndicatorValue,
  indicatorName,
  isApplicable,
  isOverlay,
} from './lib/indicators/definitions';
import type { IndicatorInstance, IndicatorParams } from './lib/indicators/types';

export interface IndicatorLegendProps {
  instances: readonly IndicatorInstance[];
  /** Valor de cada línea de cada indicador en la vela de la leyenda (por `id`). */
  readouts: Readonly<Record<string, IndicatorReadout[]>>;
  /** Color principal de cada indicador (por `id`); sin él, el punto queda sin color. */
  colors: Readonly<Record<string, string>>;
  interval: Timeframe;
  /** Modo comparación: los indicadores superpuestos al precio quedan ocultos. */
  comparing?: boolean;
  /** Decimales del precio, para las medias, el MACD y el ATR. */
  decimals: number;
  onUpdate: (id: string, params: IndicatorParams) => void;
  onRemove: (id: string) => void;
  /** Dónde va el foco si se quita el último chip (el botón del menú de indicadores). */
  fallbackFocus?: () => void;
}

const ICON_BUTTON =
  'inline-flex size-6 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-foreground';

/**
 * Los indicadores activos como chips bajo la leyenda: color, nombre con parámetros ("SMA 20"), el
 * valor de cada línea en la vela bajo el cursor (o la última) y los botones para editar los
 * parámetros y quitarlo. Editar abre un diálogo debajo de los chips.
 */
export function IndicatorLegend({
  instances,
  readouts,
  colors,
  interval,
  comparing = false,
  decimals,
  onUpdate,
  onRemove,
  fallbackFocus,
}: IndicatorLegendProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  /** Qué botón recupera el foco tras cerrar el editor o quitar un chip (se usa tras repintar). */
  const refocusRef = useRef<string | null>(null);

  useEffect(() => {
    const id = refocusRef.current;
    if (!id) return;
    refocusRef.current = null;
    const target = rootRef.current?.querySelector<HTMLElement>(`[data-focus-id="${id}"]`);
    if (target) target.focus();
    else fallbackFocus?.();
  });

  const editing = instances.find((instance) => instance.id === editingId) ?? null;

  function closeEditor(id: string) {
    setEditingId(null);
    refocusRef.current = `editar-${id}`;
  }

  function remove(instance: IndicatorInstance, position: number) {
    const neighbour = instances[position + 1] ?? instances[position - 1];
    setAnnouncement(`${indicatorName(instance)} quitado del gráfico`);
    if (editingId === instance.id) setEditingId(null);
    onRemove(instance.id);
    refocusRef.current = neighbour ? `quitar-${neighbour.id}` : 'ninguno';
  }

  return (
    <div ref={rootRef} className="space-y-2 empty:hidden">
      {instances.length > 0 && (
        <ul aria-label="Indicadores activos" className="flex flex-wrap gap-1.5">
          {instances.map((instance, position) => {
            const name = indicatorName(instance);
            const definition = DEFINITIONS[instance.kind];
            const hiddenWhileComparing = comparing && isOverlay(instance.kind);
            const inactive = !isApplicable(instance.kind, interval);
            const lines = readouts[instance.id] ?? [];
            return (
              <li
                key={instance.id}
                data-indicator={instance.id}
                className="inline-flex max-w-full items-center gap-1.5 rounded-2xl border bg-surface py-0.5 pr-1 pl-2.5 text-xs"
              >
                <span
                  aria-hidden="true"
                  data-color={colors[instance.id]}
                  style={{ backgroundColor: colors[instance.id] ?? 'transparent' }}
                  className="size-2.5 shrink-0 rounded-full border"
                />
                <span className="font-medium whitespace-nowrap">{name}</span>
                {hiddenWhileComparing ? (
                  <span className="text-muted-foreground">Oculto al comparar</span>
                ) : inactive ? (
                  <span className="text-muted-foreground">solo intradía</span>
                ) : (
                  <span className="tabular flex flex-wrap gap-x-2 text-muted-foreground">
                    {lines.length === 0 ? (
                      <span>—</span>
                    ) : (
                      lines.map((line) => (
                        <span key={line.key} data-line={line.key}>
                          {line.label && <span className="mr-1">{line.label}</span>}
                          <span className="text-foreground">
                            {formatIndicatorValue(instance.kind, line.value, decimals)}
                          </span>
                        </span>
                      ))
                    )}
                  </span>
                )}
                {definition.params.length > 0 && (
                  <button
                    type="button"
                    aria-label={`Editar ${name}`}
                    aria-expanded={editingId === instance.id}
                    data-focus-id={`editar-${instance.id}`}
                    onClick={() => setEditingId(editingId === instance.id ? null : instance.id)}
                    className={ICON_BUTTON}
                  >
                    <svg
                      viewBox="0 0 16 16"
                      width="12"
                      height="12"
                      aria-hidden="true"
                      className="fill-none stroke-current"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M11 2.5 13.5 5 5.5 13H3v-2.5z" />
                    </svg>
                  </button>
                )}
                <button
                  type="button"
                  aria-label={`Quitar ${name}`}
                  data-focus-id={`quitar-${instance.id}`}
                  onClick={() => remove(instance, position)}
                  className={ICON_BUTTON}
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="12"
                    height="12"
                    aria-hidden="true"
                    className="fill-none stroke-current"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  >
                    <path d="m4 4 8 8M12 4l-8 8" />
                  </svg>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {editing && (
        <IndicatorEditor
          key={editing.id}
          instance={editing}
          onApply={(params) => {
            onUpdate(editing.id, params);
            setAnnouncement(`${indicatorName({ kind: editing.kind, params })} actualizado`);
            closeEditor(editing.id);
          }}
          onCancel={() => closeEditor(editing.id)}
        />
      )}

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
