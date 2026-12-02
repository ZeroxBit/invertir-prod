import type { Signal } from '@invertir/shared';
import type { BadgeVariant } from '@/components/ui';

/** Color del texto de cada señal: compra en verde, venta en rojo y neutral apagado. */
export const SIGNAL_TEXT_CLASS: Readonly<Record<Signal, string>> = {
  strong_buy: 'text-positive',
  buy: 'text-positive',
  neutral: 'text-muted-foreground',
  sell: 'text-negative',
  strong_sell: 'text-negative',
};

/** Variante de `Badge` de cada señal. */
export const SIGNAL_BADGE_VARIANT: Readonly<Record<Signal, BadgeVariant>> = {
  strong_buy: 'positive',
  buy: 'positive',
  neutral: 'neutral',
  sell: 'negative',
  strong_sell: 'negative',
};

/** Indicador gráfico que acompaña al texto (el color nunca va solo): más flechas, más fuerza. */
export const SIGNAL_MARK: Readonly<Record<Signal, string>> = {
  strong_buy: '▲▲',
  buy: '▲',
  neutral: '–',
  sell: '▼',
  strong_sell: '▼▼',
};

/** `true` para compra fuerte y venta fuerte. */
export function isStrongSignal(signal: Signal): boolean {
  return signal === 'strong_buy' || signal === 'strong_sell';
}
