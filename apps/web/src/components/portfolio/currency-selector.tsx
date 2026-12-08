'use client';

import { PORTFOLIO_CURRENCIES, type PortfolioCurrency } from '@invertir/shared';
import { useId } from 'react';
import { cx } from '@/components/ui';

export interface CurrencySelectorProps {
  value: PortfolioCurrency | null;
  onChange: (currency: PortfolioCurrency) => void;
  disabled?: boolean;
}

/** Selector de la divisa base (USD / MXN): grupo de botones de radio, accesible con flechas. */
export function CurrencySelector({ value, onChange, disabled = false }: CurrencySelectorProps) {
  const name = useId();
  return (
    <fieldset className="min-w-0 border-0 p-0" disabled={disabled}>
      <legend className="sr-only">Divisa de los totales</legend>
      <div className="inline-flex items-center gap-2">
        <span aria-hidden="true" className="text-sm text-muted-foreground">
          Ver en
        </span>
        <div className="inline-flex gap-1 rounded-lg border bg-surface-muted p-1">
          {PORTFOLIO_CURRENCIES.map((currency) => (
            <label
              key={currency}
              className={cx(
                'flex h-8 min-w-14 cursor-pointer items-center justify-center rounded-md px-3 text-sm font-medium text-muted-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-1 has-[:focus-visible]:outline-accent',
                value === currency && 'bg-surface text-foreground shadow-sm',
              )}
            >
              <input
                type="radio"
                name={name}
                value={currency}
                checked={value === currency}
                onChange={() => onChange(currency)}
                className="sr-only"
              />
              {currency}
            </label>
          ))}
        </div>
      </div>
    </fieldset>
  );
}
