import { describeAlertCondition, type AlertItem } from '@invertir/shared';
import Link from 'next/link';
import { Badge, Card, cx, type BadgeVariant } from '@/components/ui';
import {
  ALERT_STATE_LABELS,
  alertState,
  formatObserved,
  stateExplanation,
  type AlertState,
} from '@/lib/alerts/status';
import { instrumentHref } from '@/lib/links';
import { LocalTime } from '@/lib/local-time';
import { QuoteTime } from '@/lib/quote-time';

const STATE_VARIANTS: Record<AlertState, BadgeVariant> = {
  active: 'positive',
  waiting: 'warning',
  paused: 'neutral',
  triggered: 'info',
};

export interface AlertCardProps {
  alert: AlertItem;
  /** Hay una acción en curso sobre esta alerta: se bloquean sus botones. */
  busy?: boolean;
  onPause: (alert: AlertItem) => void;
  onResume: (alert: AlertItem) => void;
  onEdit: (alert: AlertItem) => void;
  onDelete: (alert: AlertItem) => void;
}

const BUTTON =
  'inline-flex h-9 cursor-pointer items-center rounded-md border px-3 text-sm font-medium hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50';

/**
 * Una alerta: instrumento, condición, estado (con texto, no solo color), último valor visto y cuándo,
 * y las acciones pausar, reactivar, editar y borrar.
 *
 * - **Activa**: se comprueba y avisará al cruzar.
 * - **En espera**: la condición ya se cumplía al activarla; avisará cuando deje de cumplirse y vuelva
 *   a cruzar (o, en el cambio %, desde la siguiente sesión).
 * - **Pausada**: no se comprueba.
 * - **Disparada**: ya avisó una vez (con su fecha y valor); se puede reactivar.
 */
export function AlertCard({
  alert,
  busy = false,
  onPause,
  onResume,
  onEdit,
  onDelete,
}: AlertCardProps) {
  const { instrument, condition } = alert;
  const state = alertState(alert);
  const explanation = stateExplanation(alert);
  const text = describeAlertCondition(condition, instrument.currency);
  const label = `«${text}» de ${instrument.symbol}`;

  return (
    <Card as="li" className="space-y-3" data-state={state} data-alert-id={alert.id}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <Link
              href={instrumentHref(instrument.symbol)}
              className="text-lg font-semibold tracking-tight hover:text-accent hover:underline"
            >
              {instrument.symbol}
            </Link>
            <span className="text-sm break-words text-muted-foreground">{instrument.name}</span>
          </p>
          <p className="mt-0.5 font-medium break-words">{text}</p>
        </div>
        <Badge variant={STATE_VARIANTS[state]} data-testid="alert-state">
          {ALERT_STATE_LABELS[state]}
        </Badge>
      </div>

      {explanation && <p className="text-sm text-muted-foreground">{explanation}</p>}

      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">Último valor visto</dt>
          <dd>
            {alert.lastEvaluatedAt ? (
              <>
                <span className="font-medium tabular-nums">
                  {formatObserved(condition.kind, alert.lastValue, instrument)}
                </span>{' '}
                <span className="text-muted-foreground">
                  ·{' '}
                  <QuoteTime
                    iso={alert.lastEvaluatedAt}
                    symbol={instrument.symbol}
                    type={instrument.type}
                  />
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">Aún no se ha comprobado</span>
            )}
          </dd>
        </div>
        {alert.triggeredAt && (
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">Disparada</dt>
            <dd>
              <LocalTime iso={alert.triggeredAt} />
              {alert.triggeredValue !== null && (
                <>
                  {' '}
                  <span className="font-medium tabular-nums">
                    con {formatObserved(condition.kind, alert.triggeredValue, instrument)}
                  </span>
                </>
              )}
            </dd>
          </div>
        )}
        {alert.note && (
          <div className="flex flex-wrap gap-x-2 sm:col-span-2">
            <dt className="text-muted-foreground">Nota</dt>
            <dd className="break-words">{alert.note}</dd>
          </div>
        )}
      </dl>

      <div className={cx('flex flex-wrap gap-2', busy && 'opacity-80')}>
        {alert.status === 'active' ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onPause(alert)}
            aria-label={`Pausar la alerta ${label}`}
            className={BUTTON}
          >
            Pausar
          </button>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => onResume(alert)}
            aria-label={`Reactivar la alerta ${label}`}
            className={BUTTON}
          >
            Reactivar
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() => onEdit(alert)}
          aria-label={`Editar la alerta ${label}`}
          className={BUTTON}
        >
          Editar
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onDelete(alert)}
          aria-label={`Borrar la alerta ${label}`}
          className={cx(BUTTON, 'text-negative')}
        >
          Borrar
        </button>
      </div>
    </Card>
  );
}
