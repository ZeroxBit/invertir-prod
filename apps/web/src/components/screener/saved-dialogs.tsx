'use client';

import { SAVED_SCREENS_MAX, SAVED_SCREEN_NAME_MAX, type SavedScreen } from '@invertir/shared';
import { useId, useRef, useState, type FormEvent } from 'react';
import { Modal } from '@/components/ui';
import { DUPLICATE_NAME_TEXT, LIMIT_TEXT, describeSavedError } from '@/lib/screener/errors';
import { nameKey } from '@/lib/screener/use-saved-screens';

const FIELD =
  'h-10 w-full rounded-md border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground disabled:opacity-60 aria-[invalid=true]:border-negative sm:text-sm';

/**
 * Error de un nombre, o `null` si vale: vacío, demasiado largo o el de otro filtro (sin distinguir
 * mayúsculas). `others` son los demás filtros guardados.
 */
export function nameError(name: string, others: readonly SavedScreen[]): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Escribe un nombre.';
  if (trimmed.length > SAVED_SCREEN_NAME_MAX) {
    return `El nombre admite como mucho ${SAVED_SCREEN_NAME_MAX} caracteres.`;
  }
  if (others.some((item) => nameKey(item.name) === nameKey(trimmed))) return DUPLICATE_NAME_TEXT;
  return null;
}

interface NameFormProps {
  /** Texto de la acción («Guardar», «Cambiar nombre»). */
  submitLabel: string;
  /** El nombre con el que empieza el campo. */
  initialName: string;
  /** Los demás filtros guardados (para el nombre repetido); `null` si no se conocen. */
  others: readonly SavedScreen[] | null;
  /** Lo que impide guardar aunque el nombre valga (el tope de filtros). */
  blocked?: string;
  /** Guarda con el nombre ya limpio; lanza si falla. */
  onSubmit: (name: string) => Promise<void>;
  onCancel: () => void;
  /** Cómo se cuenta un fallo de `onSubmit`. */
  describeError: (failure: unknown) => string;
}

function NameForm({
  submitLabel,
  initialName,
  others,
  blocked,
  onSubmit,
  onCancel,
  describeError,
}: NameFormProps) {
  const fieldId = useId();
  const errorId = useId();
  const [name, setName] = useState(initialName);
  const [touched, setTouched] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const invalid = nameError(name, others ?? []);
  const shown = failure ?? (touched ? invalid : null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busyRef.current || blocked) return;
    setTouched(true);
    if (invalid) return;
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await onSubmit(name.trim());
    } catch (error) {
      setFailure(describeError(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-4">
      <div className="space-y-1.5">
        <label htmlFor={fieldId} className="text-sm font-medium">
          Nombre
        </label>
        <input
          id={fieldId}
          type="text"
          value={name}
          maxLength={SAVED_SCREEN_NAME_MAX}
          autoComplete="off"
          disabled={busy}
          aria-invalid={shown ? true : undefined}
          aria-describedby={shown ? errorId : undefined}
          onChange={(event) => {
            setName(event.target.value);
            setFailure(null);
          }}
          className={FIELD}
        />
      </div>
      {blocked && (
        <p
          role="alert"
          className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
        >
          {blocked}
        </p>
      )}
      {shown && !blocked && (
        <p id={errorId} role="alert" className="text-sm text-negative">
          {shown}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="h-10 cursor-pointer rounded-md border px-4 text-sm font-medium hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={busy || Boolean(blocked)}
          aria-busy={busy}
          className="h-10 cursor-pointer rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Guardando…' : submitLabel}
        </button>
      </div>
    </form>
  );
}

export interface SaveScreenDialogProps {
  open: boolean;
  onClose: () => void;
  /** Los filtros guardados que ya hay; `null` si no se pudieron cargar. */
  items: readonly SavedScreen[] | null;
  /** Guarda el filtro actual con ese nombre; lanza si falla. */
  onSave: (name: string) => Promise<void>;
}

/**
 * Diálogo «Guardar filtro»: pide el nombre y guarda la consulta actual (filtros, vista y orden). Avisa
 * del nombre repetido y del tope de {@link SAVED_SCREENS_MAX} filtros, y cuenta los fallos de la API.
 */
export function SaveScreenDialog({ open, onClose, items, onSave }: SaveScreenDialogProps) {
  const full = items !== null && items.length >= SAVED_SCREENS_MAX;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Guardar filtro"
      description="Se guardan los filtros, la vista y el orden que ves ahora."
    >
      <NameForm
        submitLabel="Guardar"
        initialName=""
        others={items}
        blocked={full ? LIMIT_TEXT : undefined}
        onSubmit={onSave}
        onCancel={onClose}
        describeError={(failure) => describeSavedError(failure, 'save')}
      />
    </Modal>
  );
}

export interface RenameScreenDialogProps {
  /** El filtro que se renombra; `null` con el diálogo cerrado. */
  screen: SavedScreen | null;
  onClose: () => void;
  /** Los filtros guardados (el renombrado incluido). */
  items: readonly SavedScreen[] | null;
  /** Cambia el nombre; lanza si falla. */
  onRename: (screen: SavedScreen, name: string) => Promise<void>;
}

/** Diálogo «Cambiar nombre»: el campo empieza con el nombre de ahora y avisa del nombre repetido. */
export function RenameScreenDialog({ screen, onClose, items, onRename }: RenameScreenDialogProps) {
  return (
    <Modal open={screen !== null} onClose={onClose} title="Cambiar nombre del filtro">
      {screen && (
        <NameForm
          key={screen.id}
          submitLabel="Cambiar nombre"
          initialName={screen.name}
          others={items?.filter((item) => item.id !== screen.id) ?? null}
          onSubmit={(name) => onRename(screen, name)}
          onCancel={onClose}
          describeError={(failure) => describeSavedError(failure, 'rename')}
        />
      )}
    </Modal>
  );
}
