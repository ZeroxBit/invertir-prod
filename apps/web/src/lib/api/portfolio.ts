import type {
  PortfolioCurrency,
  PortfolioHistoryResponse,
  PortfolioRange,
  PortfolioResponse,
  PortfolioTransaction,
  TransactionInput,
  TransactionsQuery,
  TransactionsResponse,
} from '@invertir/shared';
import { fetchJson, type ApiRequestOptions } from './client';

/** `GET /portfolio?currency=`: totales, posiciones, distribución y avisos, en la divisa base. */
export function getPortfolio(
  currency: PortfolioCurrency,
  options: ApiRequestOptions = {},
): Promise<PortfolioResponse> {
  return fetchJson<PortfolioResponse>('/portfolio', {
    cache: 'no-store',
    ...options,
    query: { currency },
  });
}

/** `GET /portfolio/history?currency=&range=`: valor y capital aportado por sesión. */
export function getPortfolioHistory(
  currency: PortfolioCurrency,
  range: PortfolioRange,
  options: ApiRequestOptions = {},
): Promise<PortfolioHistoryResponse> {
  return fetchJson<PortfolioHistoryResponse>('/portfolio/history', {
    cache: 'no-store',
    ...options,
    query: { currency, range },
  });
}

/** `GET /portfolio/transactions`: una página de operaciones, de la más reciente a la más antigua. */
export function getPortfolioTransactions(
  query: TransactionsQuery = {},
  options: ApiRequestOptions = {},
): Promise<TransactionsResponse> {
  const { symbol, type, from, to, cursor, limit } = query;
  return fetchJson<TransactionsResponse>('/portfolio/transactions', {
    cache: 'no-store',
    ...options,
    query: { symbol, type, from, to, cursor, limit },
  });
}

/**
 * `POST /portfolio/transactions` (201): registra una operación. Responde 400 si algo no es válido y
 * 409 (`insufficient_quantity`) si una venta superaría lo que se tenía; ambos con un `message` en
 * español listo para mostrar.
 */
export function createTransaction(
  input: TransactionInput,
  options: ApiRequestOptions = {},
): Promise<PortfolioTransaction> {
  return fetchJson<PortfolioTransaction>('/portfolio/transactions', {
    ...options,
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** `PUT /portfolio/transactions/:id` (200): reemplaza una operación. Mismos errores que al crear. */
export function updateTransaction(
  id: number,
  input: TransactionInput,
  options: ApiRequestOptions = {},
): Promise<PortfolioTransaction> {
  return fetchJson<PortfolioTransaction>(`/portfolio/transactions/${encodeURIComponent(id)}`, {
    ...options,
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

/** `DELETE /portfolio/transactions/:id` (204). Responde 409 si borrarla dejaría una venta sin cubrir. */
export function deleteTransaction(id: number, options: ApiRequestOptions = {}): Promise<void> {
  return fetchJson<void>(`/portfolio/transactions/${encodeURIComponent(id)}`, {
    ...options,
    method: 'DELETE',
  });
}
