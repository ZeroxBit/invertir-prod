'use client';

import type { InstrumentSummary } from '@invertir/shared';
import { useRouter } from 'next/navigation';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { StarIcon } from '@/components/favorites/star-icon';
import { Badge } from '@/components/ui/badge';
import { cx } from '@/components/ui/cx';
import { useFavorites } from '@/lib/favorites';
import { instrumentHref } from '@/lib/links';
import { Highlight } from './highlight';
import { SearchIcon } from './search-icon';
import { instrumentTypeLabel } from './type-label';
import { SEARCH_MAX_LENGTH, useInstrumentSearch } from './use-instrument-search';
import { useSearchShortcuts } from './use-search-shortcuts';

export interface SearchBoxProps {
  /**
   * `header`: campo compacto de la cabecera, con la lista flotante bajo él y la pista del atajo.
   * `panel`: campo a ancho completo (panel móvil) con la lista dentro del flujo.
   */
  variant?: 'header' | 'panel';
  /** Enfoca el campo al montarse. */
  autoFocus?: boolean;
  /** Registra los atajos `/` y Ctrl/⌘+K para enfocar el campo (por defecto, solo en `header`). */
  shortcuts?: boolean;
  /** Se llama si un atajo no pudo enfocar el campo porque está oculto (por ejemplo, en móvil). */
  onShortcutBlocked?: () => void;
  /** Se llama tras elegir un resultado (y navegar a su ficha, o entregarlo a `onSelect`). */
  onNavigate?: () => void;
  /**
   * Si se da, elegir un resultado lo entrega aquí EN LUGAR de navegar a su ficha (por ejemplo, para
   * añadir un símbolo a la comparación del gráfico). La cabecera no la usa y sigue navegando.
   */
  onSelect?: (item: InstrumentSummary) => void;
}

const ROOT_CLASS = {
  header:
    'w-52 transition-[width] duration-150 focus-within:w-64 xl:w-64 xl:focus-within:w-80 motion-reduce:transition-none',
  panel: 'w-full',
} as const;

const INPUT_CLASS = {
  header: 'h-9 text-sm focus:bg-surface',
  panel: 'h-10 text-base',
} as const;

const POPUP_CLASS = {
  header:
    'absolute top-full right-0 z-50 mt-1.5 w-[min(28rem,calc(100vw-2rem))] overflow-hidden rounded-lg border bg-surface shadow-lg',
  panel: 'mt-2 overflow-hidden rounded-lg border bg-surface',
} as const;

const LIST_MAX_HEIGHT = {
  header: 'max-h-80',
  panel: 'max-h-[60vh]',
} as const;

function resultsText(count: number): string {
  return count === 1 ? '1 resultado' : `${count} resultados`;
}

/** Siguiente posición al pulsar ↑/↓, con vuelta al principio y al final. */
function moveIndex(current: number, count: number, key: 'ArrowDown' | 'ArrowUp'): number {
  if (key === 'ArrowDown') return current + 1 >= count ? 0 : current + 1;
  return current <= 0 ? count - 1 : current - 1;
}

/**
 * Buscador de instrumentos con autocompletado (patrón ARIA combobox + listbox).
 *
 * El foco no sale del campo: la opción activa se indica con `aria-activedescendant`.
 * Teclado: ↑/↓ mueven la selección, Enter abre la seleccionada (o la primera), Escape cierra la
 * lista y, una segunda vez, limpia el campo, y Tab cierra la lista. `/` y Ctrl/⌘+K lo enfocan
 * desde cualquier sitio.
 */
export function SearchBox({
  variant = 'header',
  autoFocus = false,
  shortcuts = variant === 'header',
  onShortcutBlocked,
  onNavigate,
  onSelect,
}: SearchBoxProps) {
  const router = useRouter();
  const baseId = useId();
  // Símbolos favoritos: sus opciones llevan una estrella (solo indicativa, no es un botón).
  const { symbols: favoriteSymbols } = useFavorites();
  const favoriteSet = useMemo(() => new Set(favoriteSymbols), [favoriteSymbols]);
  const inputId = `${baseId}-campo`;
  const listboxId = `${baseId}-lista`;
  const optionId = (index: number) => `${baseId}-opcion-${index}`;

  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  /** Consulta cuyo primer resultado se abrirá en cuanto llegue (Enter antes de tiempo). */
  const submitPending = useRef<string | null>(null);

  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const { state, schedule, searchNow, cancel, reset } = useInstrumentSearch(handleSettled);

  // Con otra lista de resultados la selección vuelve a "ninguna".
  const [seenResults, setSeenResults] = useState(state.results);
  if (seenResults !== state.results) {
    setSeenResults(state.results);
    setActiveIndex(-1);
  }

  useSearchShortcuts(inputRef, { enabled: shortcuts, onBlocked: onShortcutBlocked });

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  // Clic (o toque) fuera del buscador: cierra la lista.
  useEffect(() => {
    if (!open) return;
    function handlePointerDown(event: Event) {
      if (event.target instanceof Node && rootRef.current?.contains(event.target)) return;
      setOpen(false);
      setActiveIndex(-1);
    }
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  // Mantiene a la vista la opción activa al moverse con el teclado.
  useEffect(() => {
    if (activeIndex < 0) return;
    document.getElementById(`${baseId}-opcion-${activeIndex}`)?.scrollIntoView?.({
      block: 'nearest',
    });
  }, [activeIndex, baseId]);

  const query = value.trim();
  const { results } = state;
  const hasResults = results.length > 0;
  const showPopup = open && query !== '' && (state.status !== 'idle' || state.slow);
  const listVisible = showPopup && hasResults;
  const showSearching = showPopup && state.slow;
  const showEmpty = showPopup && !state.slow && state.status === 'success' && !hasResults;
  const showError = showPopup && !state.slow && state.status === 'error';

  let announcement = '';
  if (showPopup && !state.slow) {
    if (listVisible) announcement = resultsText(results.length);
    else if (showEmpty) announcement = 'Sin resultados';
  }

  function close() {
    setOpen(false);
    setActiveIndex(-1);
    submitPending.current = null;
  }

  function clear() {
    setValue('');
    setActiveIndex(-1);
    submitPending.current = null;
    reset();
  }

  function go(item: InstrumentSummary) {
    if (onSelect) onSelect(item);
    else router.push(instrumentHref(item.symbol));
    clear();
    setOpen(false);
    onNavigate?.();
  }

  /** Llega la respuesta de la petición vigente (con `null` si falló). */
  function handleSettled(settledQuery: string, settledResults: InstrumentSummary[] | null) {
    if (submitPending.current !== settledQuery) return;
    submitPending.current = null;
    const first = settledResults?.[0];
    if (first) go(first);
  }

  /** Enter: abre la opción seleccionada o, sin selección, la primera. */
  function submit() {
    const active = activeIndex >= 0 ? results[activeIndex] : undefined;
    if (active) {
      go(active);
      return;
    }
    if (state.status === 'success' && state.query === query) {
      const first = results[0];
      if (first) go(first);
      return;
    }
    // Resultados pendientes o de otra consulta (o la última petición falló): se pide ya y se abre
    // el primero al llegar, en vez de abrir uno que no corresponde a lo escrito.
    submitPending.current = query;
    searchNow(query);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.value;
    const nextQuery = next.trim();
    setValue(next);
    setOpen(true);
    setActiveIndex(-1);
    submitPending.current = null;
    if (nextQuery === '') {
      reset();
    } else if (state.status === 'success' && state.query === nextQuery) {
      // Solo cambió un espacio: los resultados que se ven siguen valiendo.
      cancel();
    } else {
      schedule(nextQuery);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;

    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!hasResults || query === '') return;
        event.preventDefault();
        if (!listVisible) {
          setOpen(true);
          setActiveIndex(event.key === 'ArrowDown' ? 0 : results.length - 1);
          return;
        }
        setActiveIndex((current) => moveIndex(current, results.length, event.key as 'ArrowDown'));
        return;
      }
      case 'Enter': {
        if (query === '') return;
        event.preventDefault();
        submit();
        return;
      }
      case 'Escape': {
        // Primero cierra la lista y, ya cerrada, limpia el campo. Si no hay nada que cerrar ni
        // limpiar, el evento sigue su camino (el panel móvil se cierra con él).
        if (open && query !== '') {
          event.preventDefault();
          event.stopPropagation();
          close();
        } else if (value !== '') {
          event.preventDefault();
          event.stopPropagation();
          clear();
        }
        return;
      }
      case 'Tab': {
        close();
        return;
      }
    }
  }

  // Pulsar en la lista no debe quitarle el foco al campo (si no, se cerraría antes del clic).
  function keepFocus(event: MouseEvent) {
    event.preventDefault();
  }

  const isHeader = variant === 'header';

  return (
    <div
      ref={rootRef}
      role="search"
      aria-label="Búsqueda de instrumentos"
      className={cx('relative', ROOT_CLASS[variant])}
    >
      <label htmlFor={inputId} className="sr-only">
        Buscar instrumentos
      </label>
      <div className="group relative">
        <SearchIcon
          width={16}
          height={16}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listVisible}
          aria-controls={listboxId}
          aria-activedescendant={
            listVisible && activeIndex >= 0 ? optionId(activeIndex) : undefined
          }
          aria-keyshortcuts={shortcuts ? '/ Control+K Meta+K' : undefined}
          value={value}
          maxLength={SEARCH_MAX_LENGTH}
          placeholder={isHeader ? 'Buscar…' : 'Buscar símbolo o nombre'}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onFocus={() => setOpen(true)}
          onBlur={close}
          className={cx(
            'w-full rounded-md border bg-surface-muted pr-9 pl-9 text-foreground placeholder:text-muted-foreground',
            INPUT_CLASS[variant],
          )}
        />
        {isHeader && shortcuts && value === '' ? (
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded border bg-surface px-1.5 font-sans text-xs text-muted-foreground group-focus-within:hidden"
          >
            /
          </kbd>
        ) : null}
      </div>

      {/* Anuncia el número de resultados a los lectores de pantalla. */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      <div hidden={!showPopup} onMouseDown={keepFocus} className={POPUP_CLASS[variant]}>
        {showSearching ? (
          <p className="px-3 py-2.5 text-sm text-muted-foreground">Buscando…</p>
        ) : null}
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Resultados de búsqueda"
          aria-busy={state.slow}
          hidden={!listVisible}
          className={cx(
            'overflow-y-auto py-1',
            LIST_MAX_HEIGHT[variant],
            state.slow && 'opacity-50',
          )}
        >
          {listVisible
            ? results.map((item, index) => {
                const favorite = favoriteSet.has(item.symbol);
                return (
                  <li
                    key={`${item.symbol}:${item.exchange}`}
                    id={optionId(index)}
                    role="option"
                    aria-selected={index === activeIndex}
                    aria-label={[
                      item.symbol,
                      item.name,
                      item.exchange,
                      instrumentTypeLabel(item.type),
                      favorite ? 'favorito' : '',
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    onClick={() => go(item)}
                    className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-surface-muted aria-selected:bg-accent/10 aria-selected:shadow-[inset_2px_0_0_var(--accent)]"
                  >
                    <span className="min-w-16 shrink-0 font-bold text-foreground">
                      <Highlight text={item.symbol} query={state.query} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-muted-foreground">
                      <Highlight text={item.name} query={state.query} />
                    </span>
                    {favorite && (
                      <StarIcon
                        filled
                        width={14}
                        height={14}
                        data-favorite-indicator=""
                        className="shrink-0 text-accent"
                      />
                    )}
                    <span className="shrink-0 text-xs text-muted-foreground">{item.exchange}</span>
                    <Badge>{instrumentTypeLabel(item.type)}</Badge>
                  </li>
                );
              })
            : null}
        </ul>
        {showEmpty ? (
          <p className="px-3 py-2.5 text-sm text-muted-foreground">
            Sin resultados para «{state.query}»
          </p>
        ) : null}
        {showError ? (
          <p role="alert" className="px-3 py-2.5 text-sm text-negative">
            No se pudo buscar. Inténtalo de nuevo.
          </p>
        ) : null}
      </div>
    </div>
  );
}
