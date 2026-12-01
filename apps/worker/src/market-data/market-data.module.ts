import { createMarketDataProvider, type MarketDataProvider } from '@invertir/market-data';
import { Global, Logger, Module } from '@nestjs/common';

import { describeError } from '../jobs/errors';
import { MARKET_DATA_PROVIDER, WORKER_CONFIG } from '../constants';

/**
 * Proveedor de datos de mercado según `MARKET_DATA_PROVIDER`. La fábrica lee sus claves de
 * `process.env` (donde `AppConfigModule` ya volcó el `.env` de la raíz) y nombra la variable con el
 * problema, nunca su valor.
 *
 * Con `live`, `onProviderError` deja en el log los fallos parciales del enrutador: un proveedor
 * falla (por ejemplo, Alpha Vantage sin cupo diario) mientras el otro sí responde.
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
          onProviderError: (error, context) =>
            logger.warn(
              `${context.provider} falló al pedir ${context.symbols.length} cotización(es) ` +
                `(${context.symbols.slice(0, 5).join(', ')}${context.symbols.length > 5 ? '...' : ''}); ` +
                `se usan las del otro proveedor: ${describeError(error)}`,
            ),
        });
      },
    },
  ],
  exports: [MARKET_DATA_PROVIDER],
})
export class MarketDataModule {}
