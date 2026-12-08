'use client';

import { LOCALE, toDate, DEFAULT_TIME_ZONE, NO_VALUE, type DateInput } from '@/lib/format';
import { useIsClient } from '@/lib/use-is-client';

export type NewsTimeFormat = 'time' | 'datetime';

const formats = new Map<string, Intl.DateTimeFormat>();

function format(timeZone: string, variant: NewsTimeFormat): Intl.DateTimeFormat {
  const key = `${variant}|${timeZone}`;
  let cached = formats.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat(LOCALE, {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      ...(variant === 'datetime' ? { day: 'numeric', month: 'short' } : {}),
    });
    formats.set(key, cached);
  }
  return cached;
}

/** La zona horaria del navegador (solo se conoce allí, no en el servidor). */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Hora de una noticia en la zona horaria DEL NAVEGADOR: `14:35` (`time`) o `4 dic, 14:35`
 * (`datetime`, para las listas sin encabezado de día). Funciona igual que `LocalTime`: el HTML del
 * servidor y la hidratación llevan la hora en UTC y, ya montado en el navegador, pasa a la local; así
 * no hay diferencias de hidratación. `<time dateTime>` conserva siempre el instante exacto.
 */
export function NewsTime({
  iso,
  variant = 'time',
  className,
}: {
  iso: DateInput;
  variant?: NewsTimeFormat;
  className?: string;
}) {
  const isClient = useIsClient();
  const date = toDate(iso);
  const timeZone = isClient ? browserTimeZone() : DEFAULT_TIME_ZONE;
  return (
    <time dateTime={date?.toISOString()} className={className}>
      {date ? format(timeZone, variant).format(date) : NO_VALUE}
    </time>
  );
}
