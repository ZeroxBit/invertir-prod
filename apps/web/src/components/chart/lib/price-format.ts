import { formatNumber, formatPercent, formatVolume } from '@/lib/format';

/** Formato de precio de una serie: separadores es-MX y los decimales del instrumento. */
export function customPriceFormat(decimals: number) {
  return {
    type: 'custom' as const,
    formatter: (price: number) => formatNumber(price, { decimals }),
    minMove: 10 ** -decimals,
  };
}

/** Formato del volumen (y del OBV): compacto, `1.2 M`. */
export const VOLUME_PRICE_FORMAT = {
  type: 'custom' as const,
  formatter: formatVolume,
  minMove: 1,
};

/** Formato del eje en el modo comparación: porcentaje con signo (`+12.34%`). */
export const PERCENT_PRICE_FORMAT = {
  type: 'custom' as const,
  formatter: (value: number) => formatPercent(value),
  minMove: 0.01,
};
