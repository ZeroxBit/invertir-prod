import type { Candle } from '@invertir/shared';

/**
 * Indica si hay volumen que dibujar. Las divisas y las criptomonedas suelen traer todo el volumen
 * en 0 (o sin dato): en ese caso no se muestra el panel de volumen.
 */
export function hasVolume(candles: readonly Candle[]): boolean {
  return candles.some((candle) => Number.isFinite(candle.volume) && candle.volume > 0);
}
