import type { InstrumentDetail, TechnicalAnalysis, TechnicalTimeframe } from '@invertir/shared';
import { formatNumber, formatPrice, formatSessionDate } from '@/lib/format';
import { LocalTime } from '@/lib/local-time';
import { TIMEFRAME_LABELS, isSessionTimeframe } from './lib/timeframes';

export interface AnalysisHeaderProps {
  instrument: Pick<InstrumentDetail, 'symbol' | 'type' | 'currency'>;
  interval: TechnicalTimeframe;
  /** Análisis de la temporalidad; `null` si no se pidió (instrumento sin seguimiento) o falló. */
  analysis: Pick<TechnicalAnalysis, 'asOf' | 'price' | 'candles' | 'available'> | null;
}

/** Texto de la divisa para la nota bajo el título (las divisas son tasas: no llevan moneda). */
export function currencyNote(instrument: Pick<InstrumentDetail, 'type' | 'currency'>): string {
  if (instrument.type === 'forex') return 'Tipos de cambio.';
  const currency = instrument.currency === 'GBX' ? 'GBX (peniques de libra)' : instrument.currency;
  return `Precios en ${currency}.`;
}

/**
 * Cabecera de la sección: "Análisis técnico · Diario", la fecha de la última vela, el precio usado
 * y el número de velas, y el aviso legal.
 *
 * La última vela de una temporalidad diaria o mayor es la fecha de una SESIÓN (00:00 UTC): se
 * muestra como fecha en UTC, porque en la hora local de México saldría el día anterior. Las
 * intradía llevan la hora local del navegador (`LocalTime`).
 */
export function AnalysisHeader({ instrument, interval, analysis }: AnalysisHeaderProps) {
  const { asOf } = analysis ?? {};

  return (
    <header className="space-y-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="text-xl font-semibold tracking-tight">
          Análisis técnico · {TIMEFRAME_LABELS[interval]}
        </h2>
        {analysis?.available && asOf && (
          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
            <div className="flex gap-1.5">
              <dt>Última vela:</dt>
              <dd className="font-medium text-foreground">
                {isSessionTimeframe(interval) ? (
                  <time dateTime={asOf}>{formatSessionDate(asOf)}</time>
                ) : (
                  <LocalTime iso={asOf} />
                )}
              </dd>
            </div>
            <div className="flex gap-1.5">
              <dt>Precio usado:</dt>
              <dd className="tabular font-medium text-foreground">
                {formatPrice(analysis.price, undefined, {
                  symbol: instrument.symbol,
                  type: instrument.type,
                })}
              </dd>
            </div>
            <div className="flex gap-1.5">
              <dt>Velas:</dt>
              <dd className="tabular font-medium text-foreground">
                {formatNumber(analysis.candles, { decimals: 0 })}
              </dd>
            </div>
          </dl>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{currencyNote(instrument)}</p>
      <p role="note" className="text-sm text-muted-foreground">
        Indicadores automáticos con fines informativos; no son una recomendación de inversión.
      </p>
    </header>
  );
}
