import { createMarketDataProvider, type MarketDataProvider } from '@invertir/market-data';
import { Global, Logger, Module } from '@nestjs/common';

import { counted } from '../common/plural';
import { describeError } from '../jobs/errors';
import { MARKET_DATA_PROVIDER, WORKER_CONFIG } from '../constants';

/** Símbolos que se nombran como máximo en el aviso. */
const MAX_LISTED_SYMBOLS = 5;

/**
 * Aviso de un fallo de cotizaciones que no llega al llamador como excepción porque se devolvió lo que
 * sí se pudo obtener: `alphavantage: sin cotización para 1 símbolo (VUSA.L): provider: <mensaje>`.
 * Vale para un proveedor que falla del todo (el otro responde) y para un símbolo que falla dentro de
 * un proveedor mientras los demás no. Sin claves: `describeError` ya las quita.
 */
export function describeProviderError(
  error: unknown,
  context: { provider: string; symbols: readonly string[] },
): string {
  const listed = context.symbols.slice(0, MAX_LISTED_SYMBOLS).join(', ');
  const more = context.symbols.length > MAX_LISTED_SYMBOLS ? ', ...' : '';
  return (
    `${context.provider}: sin cotización para ` +
    `${counted(context.symbols.length, 'símbolo', 'símbolos')} (${listed}${more}): ` +
    describeError(error)
  );
}

/**
 * Proveedor de datos de mercado según `MARKET_DATA_PROVIDER`. La fábrica lee sus claves de
 * `process.env` (donde `AppConfigModule` ya volcó el `.env` de la raíz) y nombra la variable con el
 * problema, nunca su valor.
 *
 * Con `live`, `onProviderError` deja en el log los fallos de cotizaciones que no llegan al llamador
 * porque se devolvió lo que sí se pudo obtener: un proveedor falla del todo (por ejemplo, Alpha
 * Vantage sin cupo diario) mientras el otro responde, o un símbolo falla dentro de un proveedor y los
 * demás no. Lleva el motivo; el aviso de cada job dice qué hace con lo que falta.
 */
@Global()
@Module({
  providers: [
    {
      provide: MARKET_DATA_PROVIDER,
      inject: [WORKER_CONFIG],
      useFactory: (): MarketDataProvider => {
        const logger = new Logger('MarketData');
        return createMarketDataProvider(process.env, {
          warn: (message) => logger.warn(message),
          onProviderError: (error, context) => logger.warn(describeProviderError(error, context)),
        });
      },
    },
  ],
  exports: [MARKET_DATA_PROVIDER],
})
export class MarketDataModule {}
