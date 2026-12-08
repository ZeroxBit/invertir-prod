'use client';

import {
  MAX_TRANSACTION_NOTE,
  TRANSACTION_TYPES,
  isInsufficientQuantityError,
  majorCurrency,
  type PortfolioTransaction,
  type InstrumentSummary,
  type TransactionType,
} from '@invertir/shared';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import { createTransaction, isApiError, updateTransaction } from '@/lib/api';
import { decFormat, formatDecimalText } from '@/lib/decimal';
import {
  FIELDS_BY_TYPE,
  allowsFxRate,
  buildTransactionInput,
  describeSplit,
  emptyFormValues,
  isPenceCurrency,
  penceToPounds,
  todayLocal,
  transactionTotal,
  valuesFromTransaction,
  type FormField,
  type TransactionFormValues,
} from '@/lib/portfolio/form';
import { formatIsoDate } from '@/lib/portfolio/format';
import { cx } from '@/components/ui';
import { InstrumentPicker } from './instrument-picker';
import { TRANSACTION_TYPE_LABELS } from './labels';

export interface TransactionFormProps {
  /** Instrumento con el que se abre (al añadir desde una ficha). */
  instrument?: InstrumentSummary | null;
  /** Operación que se edita; sin ella, se crea una nueva. */
  transaction?: PortfolioTransaction;
  /** Se llama con la operación que devolvió la API. */
  onSaved: (transaction: PortfolioTransaction) => void;
  onCancel: () => void;
  /** Avisa de que hay un envío en curso (el diálogo no se puede cerrar mientras). */
  onBusyChange?: (busy: boolean) => void;
}

const inputClass =
  'h-10 w-full rounded-md border bg-surface-muted px-3 text-base text-foreground placeholder:text-muted-foreground disabled:opacity-60';

/** Un campo con su etiqueta, ayuda y error enlazados con `aria-describedby`. */
function Field({
  id,
  label,
  hint,
  error,
  optional = false,
  children,
}: {
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
        {optional && <span className="font-normal text-muted-foreground"> (opcional)</span>}
      </label>
      {children}
      {hint && (
        <p id={`${id}-ayuda`} className="mt-1 text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-sm text-negative">
          {error}
        </p>
      )}
    </div>
  );
}

/** Campo de texto con la divisa (o la unidad) pegada a la derecha. */
function UnitInput({
  id,
  value,
  unit,
  hasHint,
  error,
  onChange,
  onBlur,
  disabled,
  placeholder,
  inputMode = 'decimal',
}: {
  id: string;
  value: string;
  unit?: string;
  hasHint?: boolean;
  error?: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onBlur: () => void;
  disabled: boolean;
  placeholder?: string;
  inputMode?: 'decimal' | 'numeric';
}) {
  const describedBy = [hasHint ? `${id}-ayuda` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className="relative">
      <input
        id={id}
        name={id}
        type="text"
        inputMode={inputMode}
        autoComplete="off"
        value={value}
        onChange={onChange}
        onBlur={onBlur}
        disabled={disabled}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cx(inputClass, unit && 'pr-16', error && 'border-negative')}
      />
      {unit && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
        >
          {unit}
        </span>
      )}
    </div>
  );
}

/** Mensaje del error de la API (con el detalle de "no tenías tantas acciones" si lo trae). */
function apiErrorMessage(error: unknown): string {
  if (isApiError(error)) {
    const body = error.body;
    if (error.status === 409 && isInsufficientQuantityError(body)) {
      const { symbol, date, available, requested } = body.details;
      return `${error.message} (${symbol}: el ${formatIsoDate(date)} tenías ${formatDecimalText(available)} y se intentan vender ${formatDecimalText(requested)}.)`;
    }
    if (error.status === 0)
      return `${error.message}. Revisa que la API esté en marcha e inténtalo de nuevo.`;
    return error.message;
  }
  return 'No se pudo guardar la operación. Inténtalo de nuevo.';
}

/**
 * Formulario para crear o editar una operación (compra, venta, dividendo o split). Los campos
 * cambian según el tipo; los importes se leen como texto decimal (coma o punto, sin adivinar lo
 * ambiguo) y se envían como texto. Los errores de la API salen junto al formulario sin perder lo
 * escrito, y no se puede enviar dos veces.
 */
export function TransactionForm({
  instrument,
  transaction,
  onSaved,
  onCancel,
  onBusyChange,
}: TransactionFormProps) {
  const baseId = useId();
  const idOf = (field: string) => `${baseId}-${field}`;
  const [today] = useState(() => todayLocal());
  const editing = transaction !== undefined;

  const [values, setValues] = useState<TransactionFormValues>(() =>
    transaction ? valuesFromTransaction(transaction) : emptyFormValues({ instrument, today }),
  );
  const [touched, setTouched] = useState<ReadonlySet<FormField>>(new Set());
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const result = buildTransactionInput(values, today);
  const errors = result.ok ? {} : result.errors;
  const shown = (field: FormField): string | undefined =>
    attempted || touched.has(field) ? errors[field] : undefined;

  useEffect(() => {
    onBusyChange?.(submitting);
  }, [submitting, onBusyChange]);

  const touch = (field: FormField) =>
    setTouched((current) => (current.has(field) ? current : new Set(current).add(field)));

  function set<K extends keyof TransactionFormValues>(key: K, value: TransactionFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
    setApiError(null);
  }

  const textHandler =
    (key: keyof TransactionFormValues) => (event: ChangeEvent<HTMLInputElement>) =>
      set(key, event.target.value as never);

  const currency = values.instrument?.currency ?? null;
  const pence = isPenceCurrency(currency);
  const major = currency ? majorCurrency(currency) : null;
  const fields = FIELDS_BY_TYPE[values.type];
  const has = (field: FormField) => fields.includes(field);
  const total = transactionTotal(values);
  const fxAllowed = allowsFxRate(values.instrument) && has('fxRate');
  const busy = submitting;

  const splitFrom = Number(values.splitFrom);
  const splitTo = Number(values.splitTo);
  const splitExample =
    Number.isInteger(splitFrom) &&
    Number.isInteger(splitTo) &&
    splitFrom > 0 &&
    splitTo > 0 &&
    splitFrom !== splitTo
      ? describeSplit(splitFrom, splitTo)
      : 'Ejemplo: de 1 a 4 significa que cada acción pasa a ser 4 (con 10 acciones tendrías 40). De 4 a 1, que cada 4 se juntan en 1.';

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submittingRef.current) return;
    setAttempted(true);
    if (!result.ok) {
      // Enfoca el primer campo con error.
      const order: FormField[] = [
        'instrument',
        'date',
        'quantity',
        'price',
        'amount',
        'fee',
        'fxRate',
        'splitFrom',
        'splitTo',
        'note',
      ];
      const first = order.find((field) => errors[field] !== undefined);
      if (first) formRef.current?.querySelector<HTMLElement>(`[id$="-${first}"]`)?.focus();
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setApiError(null);
    try {
      const saved = transaction
        ? await updateTransaction(transaction.id, result.input)
        : await createTransaction(result.input);
      onSaved(saved);
    } catch (error) {
      setApiError(apiErrorMessage(error));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const unitName = values.instrument?.type === 'crypto' ? 'unidades' : 'acciones o unidades';

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-4" aria-busy={busy}>
      <fieldset disabled={busy} className="min-w-0 space-y-4 border-0 p-0">
        <div>
          <span id={idOf('tipo-etiqueta')} className="mb-1 block text-sm font-medium">
            Tipo de operación
          </span>
          <div
            role="radiogroup"
            aria-labelledby={idOf('tipo-etiqueta')}
            className="grid grid-cols-4 gap-1 rounded-lg border bg-surface-muted p-1"
          >
            {TRANSACTION_TYPES.map((type: TransactionType) => (
              <label
                key={type}
                className={cx(
                  'flex h-9 cursor-pointer items-center justify-center rounded-md text-sm font-medium text-muted-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent',
                  values.type === type && 'bg-surface text-foreground shadow-sm',
                )}
              >
                <input
                  type="radio"
                  name={idOf('tipo')}
                  value={type}
                  checked={values.type === type}
                  onChange={() => set('type', type)}
                  className="sr-only"
                />
                {TRANSACTION_TYPE_LABELS[type]}
              </label>
            ))}
          </div>
        </div>

        <Field id={idOf('instrument')} label="Instrumento">
          <InstrumentPicker
            id={idOf('instrument')}
            value={values.instrument}
            onChange={(next) => {
              set('instrument', next);
              touch('instrument');
            }}
            error={shown('instrument')}
            disabled={busy}
          />
        </Field>

        <Field id={idOf('date')} label="Fecha" error={shown('date')}>
          <input
            id={idOf('date')}
            name="date"
            type="date"
            value={values.date}
            max={today}
            onChange={textHandler('date')}
            onBlur={() => touch('date')}
            aria-invalid={shown('date') ? true : undefined}
            aria-describedby={shown('date') ? `${idOf('date')}-error` : undefined}
            className={cx(inputClass, shown('date') && 'border-negative')}
          />
        </Field>

        {pence && has('price') && (
          <p
            role="note"
            className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm"
          >
            Este instrumento cotiza en <strong>peniques (GBX)</strong>: escribe los importes en
            peniques. 100 GBX = 1 GBP.
          </p>
        )}
        {pence && has('amount') && (
          <p
            role="note"
            className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm"
          >
            Este instrumento cotiza en <strong>peniques (GBX)</strong>: escribe el importe en
            peniques. 100 GBX = 1 GBP.
          </p>
        )}

        {has('quantity') && (
          <Field
            id={idOf('quantity')}
            label={`Cantidad (${unitName})`}
            hint="Usa punto para los decimales (0.5)."
            error={shown('quantity')}
          >
            <UnitInput
              id={idOf('quantity')}
              value={values.quantity}
              onChange={textHandler('quantity')}
              onBlur={() => touch('quantity')}
              disabled={busy}
              hasHint
              error={shown('quantity')}
              placeholder="10"
            />
          </Field>
        )}

        {has('price') && (
          <Field id={idOf('price')} label="Precio por unidad" error={shown('price')}>
            <UnitInput
              id={idOf('price')}
              value={values.price}
              unit={currency ?? undefined}
              onChange={textHandler('price')}
              onBlur={() => touch('price')}
              disabled={busy}
              error={shown('price')}
              placeholder="0.00"
            />
          </Field>
        )}

        {has('amount') && (
          <Field
            id={idOf('amount')}
            label="Importe total recibido (bruto)"
            hint="El total del dividendo antes de la retención."
            error={shown('amount')}
          >
            <UnitInput
              id={idOf('amount')}
              value={values.amount}
              unit={currency ?? undefined}
              onChange={textHandler('amount')}
              onBlur={() => touch('amount')}
              disabled={busy}
              hasHint
              error={shown('amount')}
              placeholder="0.00"
            />
          </Field>
        )}

        {has('fee') && (
          <Field
            id={idOf('fee')}
            label={values.type === 'dividend' ? 'Retención o comisión' : 'Comisión'}
            hint={
              values.type === 'dividend'
                ? 'Lo que se descontó del dividendo (impuesto retenido, comisión).'
                : values.type === 'buy'
                  ? 'Se suma al costo de la compra.'
                  : 'Se resta de lo que recibes por la venta.'
            }
            optional
            error={shown('fee')}
          >
            <UnitInput
              id={idOf('fee')}
              value={values.fee}
              unit={currency ?? undefined}
              onChange={textHandler('fee')}
              onBlur={() => touch('fee')}
              disabled={busy}
              hasHint
              error={shown('fee')}
              placeholder="0"
            />
          </Field>
        )}

        {has('splitFrom') && (
          <div>
            <p className="mb-1 text-sm font-medium">Split</p>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <label
                  htmlFor={idOf('splitFrom')}
                  className="mb-1 block text-xs text-muted-foreground"
                >
                  De (acciones antes)
                </label>
                <UnitInput
                  id={idOf('splitFrom')}
                  value={values.splitFrom}
                  onChange={textHandler('splitFrom')}
                  onBlur={() => touch('splitFrom')}
                  disabled={busy}
                  error={shown('splitFrom')}
                  inputMode="numeric"
                  placeholder="1"
                />
                {shown('splitFrom') && (
                  <p id={`${idOf('splitFrom')}-error`} className="mt-1 text-sm text-negative">
                    {shown('splitFrom')}
                  </p>
                )}
              </div>
              <span aria-hidden="true" className="mt-8 text-muted-foreground">
                →
              </span>
              <div className="min-w-0 flex-1">
                <label
                  htmlFor={idOf('splitTo')}
                  className="mb-1 block text-xs text-muted-foreground"
                >
                  A (acciones después)
                </label>
                <UnitInput
                  id={idOf('splitTo')}
                  value={values.splitTo}
                  onChange={textHandler('splitTo')}
                  onBlur={() => touch('splitTo')}
                  disabled={busy}
                  error={shown('splitTo')}
                  inputMode="numeric"
                  placeholder="4"
                />
                {shown('splitTo') && (
                  <p id={`${idOf('splitTo')}-error`} className="mt-1 text-sm text-negative">
                    {shown('splitTo')}
                  </p>
                )}
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground" data-testid="split-example">
              {splitExample}
            </p>
          </div>
        )}

        {fxAllowed && major && (
          <details className="rounded-md border px-3 py-2" open={values.fxRate !== ''}>
            <summary className="cursor-pointer text-sm font-medium">Opciones avanzadas</summary>
            <div className="mt-3">
              <Field
                id={idOf('fxRate')}
                label="Tipo de cambio"
                optional
                hint={
                  <>
                    Dólares (USD) por 1 {major.currency}
                    {pence ? ' (aunque cotice en peniques)' : ''}. Si lo dejas vacío se usa el
                    cierre diario de {major.currency}/USD de la fecha de la operación. Escríbelo
                    solo si pagaste otro tipo de cambio.
                  </>
                }
                error={shown('fxRate')}
              >
                <UnitInput
                  id={idOf('fxRate')}
                  value={values.fxRate}
                  unit={`USD/${major.currency}`}
                  onChange={textHandler('fxRate')}
                  onBlur={() => touch('fxRate')}
                  disabled={busy}
                  hasHint
                  error={shown('fxRate')}
                  placeholder="Automático"
                />
              </Field>
            </div>
          </details>
        )}

        {total && (
          <div
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 rounded-md border bg-surface-muted px-3 py-2"
            role="status"
            aria-live="polite"
            data-testid="transaction-total"
          >
            <span className="text-sm text-muted-foreground">{total.label}</span>
            <span className="tabular text-base font-semibold">
              {currency ?? ''} {decFormat(total.amount, 2)}
              {pence && (
                <span data-testid="transaction-total-pounds">
                  {' '}
                  = GBP {decFormat(penceToPounds(total.amount), 2)}
                </span>
              )}
            </span>
          </div>
        )}

        <Field
          id={idOf('note')}
          label="Nota"
          optional
          hint={`${values.note.length} de ${MAX_TRANSACTION_NOTE} caracteres`}
          error={shown('note')}
        >
          <textarea
            id={idOf('note')}
            name="note"
            rows={2}
            value={values.note}
            onChange={(event) => set('note', event.target.value)}
            onBlur={() => touch('note')}
            aria-invalid={shown('note') ? true : undefined}
            aria-describedby={`${idOf('note')}-ayuda${shown('note') ? ` ${idOf('note')}-error` : ''}`}
            className={cx(inputClass, 'h-auto py-2', shown('note') && 'border-negative')}
          />
        </Field>
      </fieldset>

      {apiError && (
        <p
          role="alert"
          className="rounded-md border border-negative/40 bg-negative/10 px-3 py-2 text-sm text-negative"
          data-testid="api-error"
        >
          {apiError}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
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
          disabled={busy}
          className="h-10 cursor-pointer rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? 'Guardando…' : editing ? 'Guardar cambios' : 'Guardar operación'}
        </button>
      </div>
    </form>
  );
}
