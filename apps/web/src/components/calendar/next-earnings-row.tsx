import { weekStart, type InstrumentType } from '@invertir/shared';
import Link from 'next/link';
import { KeyStatsRow } from '@/components/instrument/key-stats-row';
import { nextEarningsLabel } from '@/lib/calendar/format';
import { calendarHref } from '@/lib/calendar/href';
import { loadNextEarnings } from '@/lib/calendar/load';

/**
 * Fila "Próximos resultados" de los datos clave del resumen de una acción: la primera presentación
 * de resultados desde hoy que todavía no se ha publicado, con su fecha y su hora (`27 ene 2027 ·
 * tras el cierre`, o solo la fecha si no se conoce la hora) y un enlace a esa semana del calendario.
 * Una empresa que ya tiene BPA o ingresos reales (por ejemplo, la que presentó esta mañana) no
 * cuenta. Solo para acciones: el calendario es de empresas.
 *
 * "Hoy" es el día en UTC del servidor: el calendario va por días de Nueva York, que nunca van por
 * delante, así que como mucho se pierde la presentación de una tarde que ya terminó.
 *
 * Es un componente de servidor asíncrono pensado para ir dentro de `<Suspense>`: no retrasa el resto
 * de la página, y si la API falla, no responde a tiempo o no hay ninguna presentación, no pinta nada.
 */
export async function NextEarningsRow({ symbol, type }: { symbol: string; type: InstrumentType }) {
  if (type !== 'stock') return null;

  const next = await loadNextEarnings(symbol, new Date().toISOString().slice(0, 10));
  if (!next) return null;

  return (
    <KeyStatsRow label="Próximos resultados">
      <Link
        href={calendarHref({ week: weekStart(next.date) })}
        className="text-accent hover:underline"
      >
        {nextEarningsLabel(next)}
      </Link>
    </KeyStatsRow>
  );
}
