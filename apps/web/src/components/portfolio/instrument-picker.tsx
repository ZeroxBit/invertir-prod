'use client';

import { isHoldable, type InstrumentSummary } from '@invertir/shared';
import {
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { Highlight } from '@/components/search/highlight';
import { SearchIcon } from '@/components/search/search-icon';
import { instrumentTypeLabel } from '@/components/search/type-label';
import { SEARCH_MAX_LENGTH, useInstrumentSearch } from '@/components/search/use-instrument-search';
import { Badge, cx } from '@/components/ui';

export interface InstrumentPickerProps {
  /** Instrumento elegido, o `null`. */
  value: InstrumentSummary | null;
  onChange: (instrument: InstrumentSummary | null) => void;
  /** Id del campo de búsqueda (para su `<label>`). */
  id: string;
  /** Texto del error, si lo hay (enlazado con `aria-describedby`). */
  error?: string;
  disabled?: boolean;
  /** Se llama al salir del campo sin haber elegido nada (para mostrar el error). */
  onBlur?: () => void;
}

function moveIndex(current: number, count: number, key: 'ArrowDown' | 'ArrowUp'): number {
  if (key === 'ArrowDown') return current + 1 >= count ? 0 : current + 1;
  return current <= 0 ? count - 1 : current - 1;
}

/**
 * Selector de instrumento del formulario de operaciones. Usa la misma búsqueda que la cabecera
 * (`useInstrumentSearch`) pero solo ofrece lo que se puede tener en el portafolio: acciones, ETF
 * y cripto. Patrón ARIA combobox + listbox; con uno elegido muestra su ficha resumida y un botón
 * "Cambiar".
 */
export function InstrumentPicker({
  value,
  onChange,
  id,
  error,
  disabled = false,
  onBlur,
}: InstrumentPickerProps) {
  const baseId = useId();
  const listboxId = `${baseId}-lista`;
  const errorId = `${baseId}-error`;
  const optionId = (index: number) => `${baseId}-opcion-${index}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const changeRef = useRef<HTMLButtonElement>(null);

  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const { state, schedule, cancel, reset } = useInstrumentSearch();

  const query = text.trim();
  const options = useMemo(
    () => state.results.filter((item) => isHoldable(item.type)),
    [state.results],
  );
  const showPopup = open && query !== '' && (state.status !== 'idle' || state.slow);
  const listVisible = showPopup && options.length > 0;
  const showSearching = showPopup && state.slow;
  const showEmpty = showPopup && !state.slow && state.status === 'success' && options.length === 0;
  const showError = showPopup && !state.slow && state.status === 'error';

  function choose(item: InstrumentSummary) {
    onChange(item);
    setText('');
    setOpen(false);
    setActiveIndex(-1);
    reset();
    // El botón "Cambiar" aparece al elegir: el foco se queda dentro del diálogo.
    requestAnimationFrame(() => changeRef.current?.focus());
  }

  function change() {
    onChange(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    const next = event.target.value;
    setText(next);
    setOpen(true);
    setActiveIndex(-1);
    if (next.trim() === '') reset();
    else schedule(next.trim());
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (options.length === 0 || query === '') return;
        event.preventDefault();
        if (!listVisible) {
          setOpen(true);
          setActiveIndex(event.key === 'ArrowDown' ? 0 : options.length - 1);
          return;
        }
        setActiveIndex((current) => moveIndex(current, options.length, event.key as 'ArrowDown'));
        return;
      }
      case 'Enter': {
        if (query === '') return;
        // Dentro de un formulario, Enter no debe enviarlo: solo elige.
        event.preventDefault();
        const active = activeIndex >= 0 ? options[activeIndex] : options[0];
        if (active) choose(active);
        return;
      }
      case 'Escape': {
        if (open && query !== '') {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          setActiveIndex(-1);
        } else if (text !== '') {
          event.preventDefault();
          event.stopPropagation();
          setText('');
          reset();
        }
        return;
      }
      case 'Tab': {
        setOpen(false);
        setActiveIndex(-1);
        return;
      }
    }
  }

  const keepFocus = (event: MouseEvent) => event.preventDefault();

  if (value) {
    return (
      <div
        className={cx(
          'flex items-center justify-between gap-3 rounded-md border bg-surface-muted px-3 py-2',
          error && 'border-negative',
        )}
        data-testid="picked-instrument"
      >
        <div className="min-w-0">
          <p className="flex items-center gap-2">
            <span className="font-semibold">{value.symbol}</span>
            <Badge>{instrumentTypeLabel(value.type)}</Badge>
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {value.name} · {value.exchange} · {value.currency}
          </p>
        </div>
        <button
          ref={changeRef}
          type="button"
          id={id}
          onClick={change}
          disabled={disabled}
          aria-label={`Cambiar instrumento (ahora ${value.symbol})`}
          className="shrink-0 cursor-pointer rounded-md px-2 py-1 text-sm font-medium text-accent hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cambiar
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <div className="relative">
        <SearchIcon
          width={16}
          height={16}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
        />
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={listVisible}
          aria-controls={listboxId}
          aria-activedescendant={
            listVisible && activeIndex >= 0 ? optionId(activeIndex) : undefined
          }
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          value={text}
          maxLength={SEARCH_MAX_LENGTH}
          placeholder="Busca por símbolo o nombre (AAPL, Apple…)"
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            cancel();
            onBlur?.();
          }}
          className={cx(
            'h-10 w-full rounded-md border bg-surface-muted pr-3 pl-9 text-base text-foreground placeholder:text-muted-foreground',
            error && 'border-negative',
          )}
        />
      </div>

      {showPopup && (
        <div
          className="absolute top-full right-0 left-0 z-10 mt-1.5 max-h-64 overflow-y-auto rounded-lg border bg-surface shadow-lg"
          onMouseDown={keepFocus}
        >
          {listVisible && (
            <ul id={listboxId} role="listbox" aria-label="Resultados de la búsqueda">
              {options.map((item, index) => (
                <li
                  key={item.symbol}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => choose(item)}
                  className={cx(
                    'flex cursor-pointer items-center justify-between gap-3 px-3 py-2',
                    index === activeIndex && 'bg-surface-muted',
                  )}
                >
                  <span className="min-w-0">
                    <span className="block font-medium">
                      <Highlight text={item.symbol} query={query} />
                    </span>
                    <span className="block truncate text-sm text-muted-foreground">
                      <Highlight text={item.name} query={query} />
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                    <Badge>{instrumentTypeLabel(item.type)}</Badge>
                    {item.currency}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {showSearching && <p className="px-3 py-3 text-sm text-muted-foreground">Buscando…</p>}
          {showEmpty && (
            <p className="px-3 py-3 text-sm text-muted-foreground">
              Sin resultados entre acciones, ETF y cripto.
            </p>
          )}
          {showError && (
            <p className="px-3 py-3 text-sm text-negative">
              No se pudo buscar. Inténtalo de nuevo.
            </p>
          )}
        </div>
      )}

      <p className="mt-1 text-xs text-muted-foreground">Solo acciones, ETF y cripto.</p>
      {error && (
        <p id={errorId} className="mt-1 text-sm text-negative">
          {error}
        </p>
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {listVisible ? `${options.length} resultados` : showEmpty ? 'Sin resultados' : ''}
      </span>
    </div>
  );
}
