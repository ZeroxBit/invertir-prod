'use client';

import { useEffect, useRef, type RefObject } from 'react';

/** Tipos de `<input>` en los que no se escribe texto (el atajo `/` sí funciona con ellos). */
const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** `true` si el elemento es un campo donde se escribe texto (input, textarea, select, editable). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(target.type);
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true;
  return (
    target.isContentEditable ||
    target.closest('[contenteditable]:not([contenteditable="false"])') !== null
  );
}

/** `/` (sin modificadores) o Ctrl/⌘+K. */
export function shortcutOf(event: KeyboardEvent): 'slash' | 'mod-k' | null {
  if (event.altKey) return null;
  if (event.key === '/' && !event.ctrlKey && !event.metaKey) return 'slash';
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'k') {
    return 'mod-k';
  }
  return null;
}

export interface SearchShortcutsOptions {
  enabled: boolean;
  /** Se llama si tras el atajo el campo no recibió el foco (está oculto por CSS). */
  onBlocked?: () => void;
}

/**
 * Atajos globales para enfocar el buscador: `/` (se ignora si el foco ya está en un campo donde
 * se escribe, para poder teclear `EUR/USD`) y Ctrl/⌘+K (funciona siempre).
 */
export function useSearchShortcuts(
  inputRef: RefObject<HTMLInputElement | null>,
  { enabled, onBlocked }: SearchShortcutsOptions,
) {
  const onBlockedRef = useRef(onBlocked);

  useEffect(() => {
    onBlockedRef.current = onBlocked;
  });

  useEffect(() => {
    if (!enabled) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      const shortcut = shortcutOf(event);
      if (!shortcut) return;
      if (shortcut === 'slash' && isEditableTarget(event.target)) return;

      const input = inputRef.current;
      if (!input) return;
      event.preventDefault();
      input.focus();
      input.select();
      // `focus()` no hace nada en un elemento con `display: none` (el campo de escritorio en móvil).
      if (document.activeElement !== input) onBlockedRef.current?.();
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [enabled, inputRef]);
}
