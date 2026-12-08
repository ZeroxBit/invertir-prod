'use client';

import {
  TRANSACTION_TYPES,
  TRANSACTIONS_DEFAULT_LIMIT,
  type PortfolioTransaction,
  type TransactionType,
  type TransactionsResponse,
} from '@invertir/shared';
import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import { Badge, Card, ConfirmDialog, type BadgeVariant } from '@/components/ui';
import { deleteTransaction, getPortfolioTransactions, isAbortError, isApiError } from '@/lib/api';
import { instrumentHref } from '@/lib/links';
import { decFormat, decFromCanonical, decMul, formatDecimalText } from '@/lib/decimal';
import { formatIsoDate } from '@/lib/portfolio/format';
import { TRANSACTION_TYPE_LABELS } from './labels';

const TYPE_VARIANTS: Readonly<Record<TransactionType, BadgeVariant>> = {
  buy: 'info',
  sell: 'warning',
  dividend: 'positive',
  split: 'neutral',
};

/** Frase corta de lo que hizo una operación ("Compra de 10 AAPL del 7 dic 2026"), para botones y avisos. */
export function describeTransaction(transaction: PortfolioTransaction): string {
  const { instrument, type } = transaction;
  const when = formatIsoDate(transaction.date);
  switch (type) {
    case 'buy':
    case 'sell':
      return `${type === 'buy' ? 'compra' : 'venta'} de ${formatDecimalText(transaction.quantity ?? '0')} ${instrument.symbol} del ${when}`;
    case 'dividend':
      return `dividendo de ${instrument.symbol} del ${when}`;
    case 'split':
      return `split de ${instrument.symbol} (${transaction.splitFrom} a ${transaction.splitTo}) del ${when}`;
  }
}

/** Detalle de los importes de una operación, con decimales exactos y en la divisa del instrumento. */
function Details({ transaction }: { transaction: PortfolioTransaction }) {
  const { type, instrument } = transaction;
  const currency = instrument.currency;
  const money = (text: string) => `${formatDecimalText(text, 2)} ${currency}`;

  if (type === 'split') {
    return (
      <p>
        De <strong>{transaction.splitFrom}</strong> a <strong>{transaction.splitTo}</strong>{' '}
        acciones
      </p>
    );
  }
  if (type === 'dividend') {
    return (
      <p>
        Importe <strong>{transaction.amount ? money(transaction.amount) : '—'}</strong>
        {transaction.fee !== '0' && Number(transaction.fee) !== 0 && (
          <span className="text-muted-foreground"> · retención {money(transaction.fee)}</span>
        )}
      </p>
    );
  }
  const total =
    transaction.quantity && transaction.price
      ? decFormat(
          decMul(decFromCanonical(transaction.quantity), decFromCanonical(transaction.price)),
          2,
        )
      : null;
  return (
    <p>
      <strong>{formatDecimalText(transaction.quantity ?? '0')}</strong> ×{' '}
      {transaction.price ? money(transaction.price) : '—'}
      {total && (
        <span className="text-muted-foreground">
          {' '}
          = {total} {currency}
        </span>
      )}
      {Number(transaction.fee) !== 0 && (
        <span className="text-muted-foreground"> · comisión {money(transaction.fee)}</span>
      )}
    </p>
  );
}

function TransactionItem({
  transaction,
  onEdit,
  onDelete,
}: {
  transaction: PortfolioTransaction;
  onEdit: (transaction: PortfolioTransaction) => void;
  onDelete: (transaction: PortfolioTransaction) => void;
}) {
  const what = describeTransaction(transaction);
  return (
    <li
      className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
      data-testid="transaction-item"
      data-id={transaction.id}
    >
      <div className="min-w-0 space-y-0.5 text-sm">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-muted-foreground">{formatIsoDate(transaction.date)}</span>
          <Badge variant={TYPE_VARIANTS[transaction.type]}>
            {TRANSACTION_TYPE_LABELS[transaction.type]}
          </Badge>
          <Link
            href={instrumentHref(transaction.instrument.symbol)}
            className="font-semibold text-accent hover:underline"
          >
            {transaction.instrument.symbol}
          </Link>
        </p>
        <Details transaction={transaction} />
        {transaction.fxRate !== null && (
          <p className="text-xs text-muted-foreground">
            Tipo de cambio fijado: {formatDecimalText(transaction.fxRate)} USD
          </p>
        )}
        {transaction.note && (
          <p className="truncate text-xs text-muted-foreground" title={transaction.note}>
            Nota: {transaction.note}
          </p>
        )}
      </div>
      <div className="flex shrink-0 gap-2">
        <button
          type="button"
          onClick={() => onEdit(transaction)}
          aria-label={`Editar ${what}`}
          className="h-8 cursor-pointer rounded-md border px-3 text-sm font-medium hover:bg-surface-muted"
        >
          Editar
        </button>
        <button
          type="button"
          onClick={() => onDelete(transaction)}
          aria-label={`Borrar ${what}`}
          className="h-8 cursor-pointer rounded-md border px-3 text-sm font-medium text-negative hover:bg-negative/10"
        >
          Borrar
        </button>
      </div>
    </li>
  );
}

function DeleteDialog({
  transaction,
  onClose,
  onDeleted,
}: {
  transaction: PortfolioTransaction | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  return (
    <ConfirmDialog
      open={transaction !== null}
      onClose={onClose}
      title="¿Borrar esta operación?"
      description={transaction ? `Se borrará la ${describeTransaction(transaction)}.` : undefined}
      confirmLabel="Borrar operación"
      onConfirm={async () => {
        if (!transaction) return;
        await deleteTransaction(transaction.id);
        onDeleted();
      }}
      describeError={(failure) =>
        isApiError(failure)
          ? failure.message
          : 'No se pudo borrar la operación. Inténtalo de nuevo.'
      }
    >
      Las posiciones y las ganancias se recalcularán sin ella. No se puede deshacer.
    </ConfirmDialog>
  );
}

interface ListState {
  /** Filtros, versión e intento a los que corresponde la lista (cambian → se reinicia). */
  key: string;
  items: PortfolioTransaction[];
  nextCursor: string | null;
  status: 'loading' | 'ready' | 'error';
  loadingMore: boolean;
  moreFailed: boolean;
}

const emptyList = (key: string, items: PortfolioTransaction[] = []): ListState => ({
  key,
  items,
  nextCursor: null,
  status: 'loading',
  loadingMore: false,
  moreFailed: false,
});

export interface TransactionsSectionProps {
  /** Símbolos entre los que se puede filtrar (los de las posiciones abiertas y cerradas). */
  symbols: readonly string[];
  /** Cambia cuando algo modificó las operaciones (se guardó, editó o borró una): vuelve a pedir la primera página. */
  version: number;
  onEdit: (transaction: PortfolioTransaction) => void;
  /** Se borró una operación. */
  onDeleted: () => void;
}

/**
 * Lista paginada de operaciones ("Cargar más") con filtro por instrumento y tipo, y con las acciones
 * de editar y borrar (el borrado pide confirmación y dice qué se borra).
 */
export function TransactionsSection({
  symbols,
  version,
  onEdit,
  onDeleted,
}: TransactionsSectionProps) {
  const symbolId = useId();
  const typeId = useId();
  const [symbol, setSymbol] = useState('');
  const [type, setType] = useState<TransactionType | ''>('');
  const [attempt, setAttempt] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<PortfolioTransaction | null>(null);
  const loadMoreRef = useRef<AbortController | null>(null);

  const filters = { symbol: symbol || undefined, type: type || undefined };
  const filtered = symbol !== '' || type !== '';
  const key = `${symbol}|${type}|${version}|${attempt}`;

  const [state, setList] = useState<ListState>(() => emptyList(key));
  // Con otros filtros, otra versión o un reintento la lista se reinicia durante el render. Al
  // cambiar solo la versión (se editó o borró algo) se siguen viendo las filas de antes mientras llega la nueva.
  let list = state;
  if (state.key !== key) {
    list = emptyList(key, state.items);
    setList(list);
  }

  // Primera página: al montar y cada vez que cambia la clave.
  useEffect(() => {
    const controller = new AbortController();
    loadMoreRef.current?.abort();
    getPortfolioTransactions(
      { symbol: symbol || undefined, type: type || undefined, limit: TRANSACTIONS_DEFAULT_LIMIT },
      { signal: controller.signal },
    )
      .then((page: TransactionsResponse) => {
        if (controller.signal.aborted) return;
        setList({
          key,
          items: page.items,
          nextCursor: page.nextCursor,
          status: 'ready',
          loadingMore: false,
          moreFailed: false,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setList({ ...emptyList(key), status: 'error' });
      });
    return () => controller.abort();
  }, [key, symbol, type]);

  function loadMore() {
    if (!list.nextCursor || list.loadingMore) return;
    const controller = new AbortController();
    loadMoreRef.current = controller;
    setList((current) => ({ ...current, loadingMore: true, moreFailed: false }));
    getPortfolioTransactions(
      { ...filters, cursor: list.nextCursor, limit: TRANSACTIONS_DEFAULT_LIMIT },
      { signal: controller.signal },
    )
      .then((page) => {
        if (controller.signal.aborted) return;
        setList((current) => ({
          ...current,
          items: [...current.items, ...page.items],
          nextCursor: page.nextCursor,
          loadingMore: false,
        }));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        setList((current) => ({ ...current, loadingMore: false, moreFailed: true }));
      });
  }

  const options = [...new Set([...symbols, ...(symbol ? [symbol] : [])])].sort();
  const selectClass = 'h-9 rounded-md border bg-surface-muted px-2 text-sm';

  return (
    <div className="space-y-3" data-testid="transactions">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor={symbolId} className="mb-1 block text-xs text-muted-foreground">
            Instrumento
          </label>
          <select
            id={symbolId}
            value={symbol}
            onChange={(event) => setSymbol(event.target.value)}
            className={selectClass}
          >
            <option value="">Todos</option>
            {options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={typeId} className="mb-1 block text-xs text-muted-foreground">
            Tipo
          </label>
          <select
            id={typeId}
            value={type}
            onChange={(event) => setType(event.target.value as TransactionType | '')}
            className={selectClass}
          >
            <option value="">Todos</option>
            {TRANSACTION_TYPES.map((option) => (
              <option key={option} value={option}>
                {TRANSACTION_TYPE_LABELS[option]}
              </option>
            ))}
          </select>
        </div>
        {filtered && (
          <button
            type="button"
            onClick={() => {
              setSymbol('');
              setType('');
            }}
            className="h-9 cursor-pointer rounded-md px-2 text-sm font-medium text-accent hover:underline"
          >
            Quitar filtros
          </button>
        )}
      </div>

      <Card padding="sm" className="sm:px-4">
        {list.status === 'error' ? (
          <div role="alert" className="space-y-2 py-4 text-sm">
            <p className="text-negative">No se pudieron cargar las operaciones.</p>
            <button
              type="button"
              onClick={() => setAttempt((current) => current + 1)}
              className="h-8 cursor-pointer rounded-md border px-3 text-sm font-medium hover:bg-surface-muted"
            >
              Reintentar
            </button>
          </div>
        ) : list.status === 'loading' && list.items.length === 0 ? (
          <p role="status" className="py-4 text-sm text-muted-foreground">
            Cargando operaciones…
          </p>
        ) : list.items.length === 0 ? (
          <p className="py-4 text-sm text-muted-foreground" data-testid="no-transactions">
            {filtered
              ? 'No hay operaciones con esos filtros.'
              : 'Todavía no hay operaciones registradas.'}
          </p>
        ) : (
          <ul className="divide-y" aria-label="Operaciones" aria-busy={list.status === 'loading'}>
            {list.items.map((transaction) => (
              <TransactionItem
                key={transaction.id}
                transaction={transaction}
                onEdit={onEdit}
                onDelete={setPendingDelete}
              />
            ))}
          </ul>
        )}
      </Card>

      {list.status === 'ready' && list.nextCursor && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={loadMore}
            disabled={list.loadingMore}
            className="h-9 cursor-pointer rounded-md border px-4 text-sm font-medium hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-60"
          >
            {list.loadingMore ? 'Cargando…' : 'Cargar más'}
          </button>
          {list.moreFailed && (
            <span role="alert" className="text-sm text-negative">
              No se pudieron cargar más. Inténtalo de nuevo.
            </span>
          )}
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {list.status === 'ready' ? `${list.items.length} operaciones cargadas` : ''}
      </p>

      <DeleteDialog
        transaction={pendingDelete}
        onClose={() => setPendingDelete(null)}
        onDeleted={() => {
          setPendingDelete(null);
          onDeleted();
        }}
      />
    </div>
  );
}
