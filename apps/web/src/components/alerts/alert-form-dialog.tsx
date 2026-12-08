'use client';

import {
  ALERT_KINDS,
  MAX_ALERT_NOTE,
  isAlertable,
  type AlertDirection,
  type AlertItem,
  type AlertKind,
  type AlertSmaPeriod,
  type CreateAlertPayload,
  type InstrumentSummary,
  type UpdateAlertPayload,
} from '@invertir/shared';
import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { INSTRUMENT_TYPE_LABELS } from '@/components/instrument/lib/labels';
import { SearchBox } from '@/components/search';
import { Badge, Modal, cx } from '@/components/ui';
import { createAlert, updateAlert } from '@/lib/alerts/api';
import {
  ALERT_KIND_LABELS,
  DEFAULT_FORM_VALUES,
  SMA_PERIOD_OPTIONS,
  buildCondition,
  conditionToForm,
  parseThreshold,
  probeCondition,
  sameCondition,
  suggestDirection,
} from '@/lib/alerts/condition';
import { describeAlertError } from '@/lib/alerts/errors';
import { notifyAlertsChanged } from '@/lib/alerts/events';
import { formatObserved, waitingExplanation } from '@/lib/alerts/status';
import { trimDecimalText } from '@/lib/decimal';
import { QuoteTime } from '@/lib/quote-time';
import { useAlertPreview, type PreviewState } from './use-alert-preview';

export interface AlertFormDialogProps {
  open: boolean;
  onClose: () => void;
  /** Instrumento ya elegido (la ficha). Sin él se elige con el buscador. */
  instrument?: InstrumentSummary | null;
  /** Alerta que se edita. Sin ella se crea una nueva. */
  alert?: AlertItem | null;
  /** Se llama tras guardar con éxito, justo antes de cerrar. */
  onSaved?: (alert: AlertItem, mode: 'created' | 'updated') => void;
}

const FIELD =
  'h-10 w-full rounded-md border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground disabled:opacity-60 aria-[invalid=true]:border-negative sm:text-sm';

const DIRECTION_LABELS: Record<AlertKind, Record<AlertDirection, string>> = {
  price: { above: 'Por encima', below: 'Por debajo' },
  change_percent: { above: 'Sube', below: 'Baja' },
  rsi: { above: 'Por encima', below: 'Por debajo' },
  sma: { above: 'Por encima de su media', below: 'Por debajo de su media' },
};

const DIRECTION_LEGENDS: Record<AlertKind, string> = {
  price: 'Avisarme cuando el precio esté',
  change_percent: 'Avisarme cuando el precio del día',
  rsi: 'Avisarme cuando el RSI esté',
  sma: 'Avisarme cuando el precio esté',
};

const THRESHOLD_HINTS: Record<Exclude<AlertKind, 'sma'>, string> = {
  price: 'Usa punto o coma para los decimales.',
  change_percent:
    'Escribe un número positivo, sin signo: «Sube» o «Baja» decide el signo. Por ejemplo, 3 para un 3 %.',
  rsi: 'El RSI de 14 periodos con velas diarias va de 0 a 100.',
};

/** Texto de lo que mide la vista previa (valor actual de lo que vigila la condición). */
function currentValueText(
  kind: AlertKind,
  preview: { value: number | null; reference: number | null },
  instrument: InstrumentSummary,
  period: AlertSmaPeriod,
): string {
  const value = formatObserved(kind, preview.value, instrument);
  switch (kind) {
    case 'price':
      return `Precio ahora: ${value}`;
    case 'change_percent':
      return `Cambio de hoy: ${value}`;
    case 'rsi':
      return `RSI (14) diario ahora: ${value}`;
    case 'sma':
      return `Precio ahora: ${value}; media de ${period} sesiones: ${formatObserved(
        'sma',
        preview.reference,
        instrument,
      )}`;
  }
}

function PreviewPanel({
  state,
  kind,
  instrument,
  period,
  hasCondition,
}: {
  state: PreviewState;
  kind: AlertKind;
  instrument: InstrumentSummary | null;
  period: AlertSmaPeriod;
  /** La condición está completa: se puede decir si ya se cumple. Si no, solo el valor actual. */
  hasCondition: boolean;
}) {
  let body;
  if (!instrument || state.status === 'idle') {
    body = <p className="text-muted-foreground">Elige el instrumento para ver cómo está ahora.</p>;
  } else if (state.status === 'loading') {
    body = <p className="text-muted-foreground">Calculando la vista previa…</p>;
  } else if (state.status === 'error') {
    body = (
      <>
        <p className="text-negative">No se pudo calcular la vista previa: {state.message}</p>
        <p className="text-muted-foreground">Aun así puedes guardar la alerta.</p>
      </>
    );
  } else {
    const { preview } = state;
    if (preview.met === null) {
      body = (
        <p>
          Todavía no hay datos de este instrumento; se empezará a seguir al crear la alerta. Si la
          condición ya se cumple con el primer precio, quedará en espera.
        </p>
      );
    } else {
      body = (
        <>
          <p>
            {currentValueText(kind, preview, instrument, period)}
            {preview.at && (
              <span className="text-muted-foreground">
                {' '}
                (dato de{' '}
                <QuoteTime iso={preview.at} symbol={instrument.symbol} type={instrument.type} />)
              </span>
            )}
          </p>
          {!hasCondition ? (
            <p className="mt-2 text-muted-foreground">
              Escribe un umbral válido para ver si la condición ya se cumple.
            </p>
          ) : preview.met ? (
            <p className="mt-2">
              <Badge variant="warning" className="mr-2">
                En espera
              </Badge>
              {waitingExplanation(kind, 'preview')}
            </p>
          ) : (
            <p className="mt-2">
              <Badge variant="positive" className="mr-2">
                Activa
              </Badge>
              La condición aún no se cumple: la alerta avisará una vez, cuando se cruce.
            </p>
          )}
        </>
      );
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={state.status === 'loading'}
      data-testid="alert-preview"
      data-state={state.status}
      className="rounded-md border bg-surface-muted/50 p-3 text-sm"
    >
      <p className="mb-1 text-xs font-medium text-muted-foreground">Vista previa</p>
      {body}
    </div>
  );
}

/** Contenido del formulario. Se monta solo con el diálogo abierto: cada apertura empieza limpia. */
function AlertFormBody({
  onClose,
  instrument: fixed,
  alert,
  onSaved,
}: Omit<AlertFormDialogProps, 'open'>) {
  const editing = alert != null;
  const lockedInstrument = fixed ?? alert?.instrument ?? null;
  const initial = useMemo(
    () => (alert ? conditionToForm(alert.condition) : DEFAULT_FORM_VALUES),
    [alert],
  );

  const ids = useId();
  const kindId = `${ids}-tipo`;
  const thresholdId = `${ids}-umbral`;
  const thresholdHelpId = `${ids}-umbral-ayuda`;
  const periodId = `${ids}-periodo`;
  const noteId = `${ids}-nota`;
  const thresholdRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);

  const [chosen, setChosen] = useState<InstrumentSummary | null>(lockedInstrument);
  const [pickError, setPickError] = useState<string | null>(null);
  const [kind, setKind] = useState<AlertKind>(initial.kind);
  const [direction, setDirection] = useState<AlertDirection>(initial.direction);
  // Al editar se respeta la dirección guardada; al crear, la sugerencia manda hasta que se elige una.
  const [directionTouched, setDirectionTouched] = useState(editing);
  const [thresholdText, setThresholdText] = useState(initial.thresholdText);
  const [thresholdBlurred, setThresholdBlurred] = useState(false);
  const [period, setPeriod] = useState<AlertSmaPeriod>(initial.period);
  const [note, setNote] = useState(alert?.note ?? '');
  const [attempted, setAttempted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const parsed = kind === 'sma' ? null : parseThreshold(thresholdText);
  const thresholdNumber = parsed?.ok ? Number(parsed.value) : null;

  // Valor actual que dio la última vista previa del mismo instrumento y tipo: sirve para sugerir la
  // dirección sin esperar a una vista previa nueva.
  const [known, setKnown] = useState<{ key: string; value: number } | null>(null);
  const knownKey = `${chosen?.symbol ?? ''}|${kind}`;
  const reference = known?.key === knownKey ? known.value : null;
  const suggested = directionTouched ? null : suggestDirection(kind, reference, thresholdNumber);
  const effectiveDirection = suggested ?? direction;

  const built = useMemo(
    () => buildCondition({ kind, direction: effectiveDirection, thresholdText, period }),
    [kind, effectiveDirection, thresholdText, period],
  );
  // Con instrumento ya hay vista previa: sin un umbral válido se pide con uno de relleno solo para
  // enseñar el valor actual (el panel no dice entonces si la condición se cumple).
  const request: CreateAlertPayload | null = chosen
    ? {
        symbol: chosen.symbol,
        condition: built.ok ? built.condition : probeCondition(kind === 'sma' ? 'price' : kind),
      }
    : null;
  const preview = useAlertPreview(request);
  if (
    preview.status === 'ready' &&
    preview.preview.value !== null &&
    (known?.key !== knownKey || known.value !== preview.preview.value)
  ) {
    setKnown({ key: knownKey, value: preview.preview.value });
  }

  // Un error no aparece mientras se escribe (a mitad de «1,» aún no hay nada malo), salvo lo ambiguo.
  const showThresholdError =
    kind !== 'sma' &&
    !built.ok &&
    (attempted || built.reason === 'ambiguous' || (thresholdBlurred && built.reason !== 'empty'));
  // «12,5» se leerá como 12.5; «200.50» y «200.5» son lo mismo y no hace falta decirlo.
  const interpreted =
    parsed?.ok && parsed.value !== trimDecimalText(thresholdText) ? parsed.value : null;

  function changeKind(next: AlertKind) {
    setKind(next);
    setThresholdText('');
    setThresholdBlurred(false);
    setAttempted(false);
    setDirection('above');
    setDirectionTouched(false);
  }

  function chooseDirection(value: AlertDirection) {
    setDirection(value);
    setDirectionTouched(true);
  }

  function pick(item: InstrumentSummary) {
    if (!isAlertable(item.type)) {
      setPickError(
        `No se pueden crear alertas de ${item.symbol} (${INSTRUMENT_TYPE_LABELS[item.type]}): solo de acciones, ETF, divisas y criptomonedas.`,
      );
      return;
    }
    setPickError(null);
    setChosen(item);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // Un doble clic (o un Intro repetido) no envía dos veces.
    if (submittingRef.current) return;
    setAttempted(true);
    setSubmitError(null);
    if (!chosen) {
      setPickError('Elige el instrumento de la alerta.');
      return;
    }
    if (!built.ok) {
      thresholdRef.current?.focus();
      return;
    }

    const trimmedNote = note.trim();
    let payload: UpdateAlertPayload | null = null;
    if (alert) {
      payload = {};
      if (!sameCondition(built.condition, alert.condition)) payload.condition = built.condition;
      if (trimmedNote !== (alert.note ?? ''))
        payload.note = trimmedNote === '' ? null : trimmedNote;
      if (Object.keys(payload).length === 0) {
        onClose();
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const saved =
        alert && payload
          ? await updateAlert(alert.id, payload, { cache: 'no-store' })
          : await createAlert(
              {
                symbol: chosen.symbol,
                condition: built.condition,
                ...(trimmedNote ? { note: trimmedNote } : {}),
              },
              { cache: 'no-store' },
            );
      notifyAlertsChanged();
      onSaved?.(saved, alert ? 'updated' : 'created');
      onClose();
    } catch (error) {
      // Lo escrito se conserva: el usuario corrige y vuelve a enviar.
      setSubmitError(
        describeAlertError(error, 'No se pudo guardar la alerta. Inténtalo de nuevo.'),
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const thresholdLabel =
    kind === 'price'
      ? `Precio${chosen ? ` (${chosen.currency})` : ''}`
      : kind === 'change_percent'
        ? 'Cambio del día (%)'
        : 'Nivel del RSI (0 a 100)';

  return (
    <Modal
      open
      onClose={onClose}
      locked={submitting}
      title={editing ? 'Editar alerta' : 'Nueva alerta'}
      description={
        editing
          ? 'Cambiar la condición vuelve a evaluar la alerta desde cero.'
          : 'Te avisaremos una sola vez, cuando la condición se cruce.'
      }
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <p className="mb-1 text-sm font-medium">Instrumento</p>
          {lockedInstrument ? (
            <p className="text-sm">
              <span className="font-semibold">{lockedInstrument.symbol}</span>{' '}
              <span className="text-muted-foreground">{lockedInstrument.name}</span>
            </p>
          ) : chosen ? (
            <div className="flex items-center justify-between gap-3 rounded-md border bg-surface-muted/50 px-3 py-2 text-sm">
              <span className="min-w-0">
                <span className="font-semibold">{chosen.symbol}</span>{' '}
                <span className="text-muted-foreground">{chosen.name}</span>
              </span>
              <button
                type="button"
                onClick={() => setChosen(null)}
                aria-label={`Cambiar el instrumento (ahora ${chosen.symbol})`}
                className="shrink-0 cursor-pointer rounded-md px-2 py-1 font-medium text-accent hover:bg-accent/10"
              >
                Cambiar
              </button>
            </div>
          ) : (
            <SearchBox variant="panel" shortcuts={false} onSelect={pick} />
          )}
          {pickError && (
            <p role="alert" className="mt-1.5 text-sm text-negative">
              {pickError}
            </p>
          )}
        </div>

        <div>
          <label htmlFor={kindId} className="mb-1 block text-sm font-medium">
            Tipo de alerta
          </label>
          <select
            id={kindId}
            value={kind}
            onChange={(event) => changeKind(event.target.value as AlertKind)}
            className={cx(FIELD, 'cursor-pointer')}
          >
            {ALERT_KINDS.map((value) => (
              <option key={value} value={value}>
                {ALERT_KIND_LABELS[value]}
              </option>
            ))}
          </select>
        </div>

        <fieldset>
          <legend className="mb-1 text-sm font-medium">{DIRECTION_LEGENDS[kind]}</legend>
          <div className="flex flex-wrap gap-2">
            {(['above', 'below'] as const).map((value) => (
              <label
                key={value}
                className={cx(
                  'inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm',
                  effectiveDirection === value && 'border-accent bg-accent/10 font-medium',
                )}
              >
                <input
                  type="radio"
                  name={`${ids}-direccion`}
                  value={value}
                  checked={effectiveDirection === value}
                  onChange={() => chooseDirection(value)}
                  // Pulsar la opción que ya estaba marcada no genera `change`, pero sí cuenta como elegirla.
                  onClick={() => chooseDirection(value)}
                  className="accent-[var(--accent)]"
                />
                {DIRECTION_LABELS[kind][value]}
              </label>
            ))}
          </div>
          {suggested && (
            <p className="mt-1.5 text-xs text-muted-foreground" data-testid="direction-suggestion">
              Dirección sugerida según el valor actual: «
              {DIRECTION_LABELS[kind][suggested].toLowerCase()}». Puedes cambiarla.
            </p>
          )}
        </fieldset>

        {kind === 'sma' ? (
          <div>
            <label htmlFor={periodId} className="mb-1 block text-sm font-medium">
              Media móvil simple de
            </label>
            <select
              id={periodId}
              value={period}
              onChange={(event) => setPeriod(Number(event.target.value) as AlertSmaPeriod)}
              className={cx(FIELD, 'cursor-pointer')}
            >
              {SMA_PERIOD_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {value} sesiones
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-muted-foreground">
              Se compara el precio con el promedio de los últimos cierres diarios.
            </p>
          </div>
        ) : (
          <div>
            <label htmlFor={thresholdId} className="mb-1 block text-sm font-medium">
              {thresholdLabel}
            </label>
            <input
              ref={thresholdRef}
              id={thresholdId}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              spellCheck={false}
              maxLength={24}
              value={thresholdText}
              onChange={(event) => setThresholdText(event.target.value)}
              onBlur={() => setThresholdBlurred(true)}
              aria-invalid={showThresholdError}
              aria-describedby={thresholdHelpId}
              className={FIELD}
            />
            <div id={thresholdHelpId} className="mt-1 space-y-0.5 text-xs">
              {showThresholdError && !built.ok ? (
                <p role="alert" className="text-negative">
                  {built.message}
                </p>
              ) : (
                <p className="text-muted-foreground">{THRESHOLD_HINTS[kind]}</p>
              )}
              {interpreted && !showThresholdError && (
                <p className="text-muted-foreground">Se leerá como {interpreted}.</p>
              )}
            </div>
          </div>
        )}

        <PreviewPanel
          state={preview}
          kind={kind}
          instrument={chosen}
          period={period}
          hasCondition={built.ok}
        />

        <div>
          <label htmlFor={noteId} className="mb-1 block text-sm font-medium">
            Nota (opcional)
          </label>
          <input
            id={noteId}
            type="text"
            value={note}
            maxLength={MAX_ALERT_NOTE}
            onChange={(event) => setNote(event.target.value)}
            className={FIELD}
          />
          <p className="mt-1 text-right text-xs text-muted-foreground tabular-nums">
            {note.length}/{MAX_ALERT_NOTE}
          </p>
        </div>

        {submitError && (
          <p
            role="alert"
            className="rounded-md border border-negative/40 bg-negative/10 px-3 py-2 text-sm text-negative"
          >
            {submitError}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="h-10 cursor-pointer rounded-md border px-4 text-sm font-medium hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting}
            className="h-10 cursor-pointer rounded-md bg-accent px-4 text-sm font-medium text-accent-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? 'Guardando…' : editing ? 'Guardar cambios' : 'Crear alerta'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Formulario de alerta en un diálogo accesible: crea una alerta nueva (con el instrumento ya puesto
 * desde la ficha, o elegido con el buscador desde /alertas) o edita una existente.
 *
 * - Tipos: precio, cambio % del día, RSI (14) diario y media de 20, 50, 100 o 200 sesiones, por
 *   encima o por debajo. En el cambio % se escribe un número positivo y se elige «Sube» o «Baja».
 * - Lo escrito se lee con coma o punto decimal, pero lo ambiguo (`1,234`) se rechaza y se explica.
 *   El umbral se envía como texto.
 * - La vista previa (con retardo, cancelando la anterior) dice el valor actual y, si la condición ya
 *   se cumple, que la alerta quedará «En espera», ANTES de guardar.
 * - Un solo envío a la vez; si falla, el mensaje de la API se muestra y lo escrito se conserva.
 */
export function AlertFormDialog({ open, ...rest }: AlertFormDialogProps) {
  return open ? <AlertFormBody {...rest} /> : null;
}
