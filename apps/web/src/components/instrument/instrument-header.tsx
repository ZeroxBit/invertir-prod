import type { InstrumentDetail } from '@invertir/shared';
import { Suspense } from 'react';
import { CreateAlertButton } from '@/components/alerts/create-alert-button';
import { FavoriteButton } from '@/components/favorites/favorite-button';
import { MarketDataBadge } from '@/components/market-data-badge';
import { AddTransactionButton } from '@/components/portfolio/add-transaction-button';
import { Badge } from '@/components/ui';
import { itemFromInstrument } from '@/lib/favorites';
import { INSTRUMENT_TYPE_LABELS, indexProxyName } from './lib/labels';
import { LivePrice } from './live-price';

/**
 * Cabecera de la ficha: símbolo, nombre, bolsa (con su MIC), tipo y divisa; las insignias de lo
 * que conviene saber ("Cierre diario", "Sin seguimiento", "S&P 500 vía ETF") y, a la derecha, el
 * precio en vivo. Los botones "Añadir a favoritos" (solo acciones y ETF), "Crear alerta" y "Añadir
 * al portafolio" van juntos, por ese orden, en su propia fila tras el nombre y los datos (en el
 * móvil, en una fila que puede partirse), no entre el símbolo y el nombre.
 */
export function InstrumentHeader({ instrument }: { instrument: InstrumentDetail }) {
  const indexName = indexProxyName(instrument.symbol);
  const exchange = instrument.micCode
    ? `${instrument.exchange} (${instrument.micCode})`
    : instrument.exchange;

  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{instrument.symbol}</h1>
          {indexName && <Badge variant="info">{indexName} vía ETF</Badge>}
          {!instrument.intraday && <Badge>Cierre diario</Badge>}
          {!instrument.tracked && <Badge variant="warning">Sin seguimiento</Badge>}
        </div>
        <p className="mt-1 text-lg text-muted-foreground">{instrument.name}</p>
        <p className="mt-1 flex flex-wrap gap-x-2 text-sm text-muted-foreground">
          <span>{exchange}</span>
          <span aria-hidden="true">·</span>
          <span>{INSTRUMENT_TYPE_LABELS[instrument.type]}</span>
          <span aria-hidden="true">·</span>
          <span>Divisa: {instrument.currency}</span>
        </p>
        {/* Cada botón solo aparece con lo que admite: favoritos (acciones y ETF), alertas y portafolio. */}
        <div className="mt-3 flex flex-wrap items-center gap-2" data-testid="instrument-actions">
          <FavoriteButton
            symbol={instrument.symbol}
            type={instrument.type}
            item={itemFromInstrument(instrument)}
            variant="action"
          />
          <CreateAlertButton instrument={instrument} />
          <AddTransactionButton instrument={instrument} />
        </div>
      </div>
      <div className="flex flex-col gap-1.5 sm:items-end">
        <LivePrice instrument={instrument} />
        {/* Si las cotizaciones son de prueba, junto al precio grande lo dice. */}
        <Suspense fallback={null}>
          <MarketDataBadge align="end" />
        </Suspense>
      </div>
    </header>
  );
}
