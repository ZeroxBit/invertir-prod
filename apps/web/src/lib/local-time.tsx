'use client';

import { formatDateTime, formatTime, toDate, type DateInput } from './format';
import { useIsClient } from './use-is-client';

export interface LocalTimeProps {
  /** Instante en ISO 8601 (por ejemplo, `Quote.updatedAt`); también acepta `Date` o segundos Unix. */
  iso: DateInput;
  /** `datetime` (por defecto) muestra fecha y hora; `time` solo la hora. */
  format?: 'datetime' | 'time';
  className?: string;
}

/**
 * Muestra un instante en la zona horaria DEL NAVEGADOR (`30 nov 2026, 14:35 GMT-6`).
 *
 * Por qué solo tras montar: la zona del navegador no se conoce en el servidor. Si el servidor
 * pintara su propia zona (normalmente UTC) y el cliente la suya, el texto sería distinto y React
 * avisaría de una diferencia de hidratación (o, peor, se quedaría con el texto del servidor). Por
 * eso el HTML del servidor (y la hidratación) lleva la hora en UTC, con la zona a la vista, y en
 * cuanto el componente se monta en el navegador la cambia por la hora local. El elemento
 * `<time dateTime>` conserva siempre el instante exacto.
 */
export function LocalTime({ iso, format = 'datetime', className }: LocalTimeProps) {
  const isClient = useIsClient();
  const date = toDate(iso);
  const timeZone = isClient ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC';
  const formatter = format === 'time' ? formatTime : formatDateTime;
  const text = formatter(iso, { timeZone, showTimeZone: true });

  return (
    <time dateTime={date?.toISOString()} className={className}>
      {text}
    </time>
  );
}
