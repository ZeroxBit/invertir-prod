'use client';

import type { Timeframe } from '@invertir/shared';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from '@/components/ui';
import { addBlockedReason, countOverlays, countPanels } from './lib/indicators/config';
import { DEFINITIONS, defaultParams, indicatorName } from './lib/indicators/definitions';
import {
  MAX_OVERLAYS,
  MAX_PANELS,
  OVERLAY_KINDS,
  PANEL_KINDS,
  type IndicatorInstance,
  type IndicatorKind,
} from './lib/indicators/types';

export interface IndicatorMenuProps {
  /** Indicadores ya activos (para los límites y los contadores). */
  instances: readonly IndicatorInstance[];
  /** Intervalo actual: el VWAP solo se puede añadir con velas intradía. */
  interval: Timeframe;
  onAdd: (kind: IndicatorKind) => void;
}

const ITEM =
  'flex w-full cursor-pointer flex-col items-start gap-0.5 rounded-md px-3 py-1.5 text-left text-sm hover:bg-surface-muted focus-visible:bg-surface-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-60 aria-disabled:hover:bg-transparent';

/**
 * Botón "Indicadores" con un menú (`role="menu"`) para añadir indicadores al gráfico: los que van
 * sobre el precio y los que tienen panel propio. Teclado: flecha abajo o Intro abren el menú y
 * mueven el foco por las opciones (Inicio y Fin saltan a los extremos), Escape lo cierra y
 * devuelve el foco al botón, y Tab lo cierra. Una opción no disponible (el VWAP en diario, o el
 * máximo de indicadores) queda marcada con `aria-disabled` y explica por qué.
 */
export function IndicatorMenu({ instances, interval, onAdd }: IndicatorMenuProps) {
  const [open, setOpen] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const notesId = useId();

  const items = () => [
    ...(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []),
  ];

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  // Al abrir, el foco va a la primera opción disponible.
  useEffect(() => {
    if (!open) return;
    const options = items();
    (options.find((item) => item.getAttribute('aria-disabled') !== 'true') ?? options[0])?.focus();
  }, [open]);

  // Un clic fuera cierra el menú.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const options = items();
    const current = options.indexOf(document.activeElement as HTMLElement);
    const focusAt = (index: number) => {
      event.preventDefault();
      options[(index + options.length) % options.length]?.focus();
    };
    switch (event.key) {
      case 'ArrowDown':
        focusAt(current + 1);
        break;
      case 'ArrowUp':
        focusAt(current === -1 ? options.length - 1 : current - 1);
        break;
      case 'Home':
        focusAt(0);
        break;
      case 'End':
        focusAt(options.length - 1);
        break;
      case 'Escape':
        event.preventDefault();
        close(true);
        break;
      case 'Tab':
        close(false);
        break;
    }
  }

  function onTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
    }
  }

  function choose(kind: IndicatorKind) {
    if (addBlockedReason(instances, kind, interval)) return;
    onAdd(kind);
    setAnnouncement(`${indicatorName({ kind, params: defaultParams(kind) })} añadido al gráfico`);
    close(true);
  }

  const overlayCount = countOverlays(instances);
  const panelCount = countPanels(instances);
  // El mensaje de cada máximo (se calcula con un tipo de cada grupo que no sea el VWAP).
  const overlayLimit =
    overlayCount >= MAX_OVERLAYS ? addBlockedReason(instances, 'sma', interval) : null;
  const panelLimit = panelCount >= MAX_PANELS ? addBlockedReason(instances, 'rsi', interval) : null;

  function renderItem(kind: IndicatorKind, groupNoteId: string | null) {
    const definition = DEFINITIONS[kind];
    const reason = addBlockedReason(instances, kind, interval);
    const ownReasonId = `${menuId}-${kind}-motivo`;
    // El VWAP explica su propia razón; los demás, la del máximo del grupo.
    const describedBy = reason ? (kind === 'vwap' ? ownReasonId : groupNoteId) : null;
    return (
      <button
        key={kind}
        type="button"
        role="menuitem"
        tabIndex={-1}
        data-kind={kind}
        aria-disabled={reason ? 'true' : undefined}
        aria-describedby={describedBy ?? undefined}
        onClick={() => choose(kind)}
        className={ITEM}
      >
        <span className="font-medium">{definition.label}</span>
        <span className="text-xs text-muted-foreground">{definition.description}</span>
        {kind === 'vwap' && reason && (
          <span id={ownReasonId} className="text-xs text-warning">
            Solo disponible con velas intradía (de 1m a 4h)
          </span>
        )}
      </button>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={onTriggerKeyDown}
        className={cx(
          'inline-flex h-9 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors hover:bg-surface-muted sm:h-8',
          open && 'bg-surface-muted',
        )}
      >
        Indicadores
        {instances.length > 0 && (
          <span className="tabular rounded-full bg-accent px-1.5 text-[0.7rem] leading-4 text-accent-foreground">
            {instances.length}
          </span>
        )}
        <svg viewBox="0 0 10 6" width="9" height="6" aria-hidden="true" className="fill-current">
          <path d="M0 0h10L5 6z" />
        </svg>
      </button>

      {open && (
        <div
          id={menuId}
          ref={menuRef}
          role="menu"
          aria-label="Añadir un indicador"
          onKeyDown={onMenuKeyDown}
          className="absolute top-full left-0 z-30 mt-1 max-h-[70vh] w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border bg-surface p-1 shadow-lg sm:right-0 sm:left-auto"
        >
          <div role="group" aria-labelledby={`${menuId}-superpuestos`}>
            <p
              id={`${menuId}-superpuestos`}
              className="px-3 pt-2 pb-1 text-xs font-semibold text-muted-foreground"
            >
              Sobre el precio ({overlayCount}/{MAX_OVERLAYS})
            </p>
            {overlayLimit && (
              <p
                id={`${notesId}-superpuestos`}
                role="note"
                className="px-3 pb-1 text-xs text-warning"
              >
                {overlayLimit}
              </p>
            )}
            {OVERLAY_KINDS.map((kind) =>
              renderItem(kind, overlayLimit ? `${notesId}-superpuestos` : null),
            )}
          </div>
          <div role="group" aria-labelledby={`${menuId}-paneles`} className="mt-1 border-t pt-1">
            <p
              id={`${menuId}-paneles`}
              className="px-3 pt-2 pb-1 text-xs font-semibold text-muted-foreground"
            >
              En un panel propio ({panelCount}/{MAX_PANELS})
            </p>
            {panelLimit && (
              <p id={`${notesId}-paneles`} role="note" className="px-3 pb-1 text-xs text-warning">
                {panelLimit}
              </p>
            )}
            {PANEL_KINDS.map((kind) => renderItem(kind, panelLimit ? `${notesId}-paneles` : null))}
          </div>
        </div>
      )}

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
