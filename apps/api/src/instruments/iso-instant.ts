/**
 * Fecha y hora ISO 8601: `YYYY-MM-DD` (se interpreta a las 00:00 UTC) o
 * `YYYY-MM-DDThh:mm[:ss[.fff]]` seguido de la zona horaria (`Z`, `+hh:mm` o `+hhmm`).
 *
 * La zona es OBLIGATORIA cuando hay hora: sin ella, el instante dependería de la zona del
 * servidor. Se interpreta a mano (sin `new Date(texto)`) porque V8 acepta fechas imposibles como
 * `2026-02-30` y las desborda al 2 de marzo.
 */
const ISO_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})(?:[Tt](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?([Zz]|[+-]\d{2}:?\d{2}))?$/;

/**
 * Convierte un texto ISO 8601 en un instante, o devuelve `null` si el formato o la fecha no son
 * válidos (mes 13, 30 de febrero, hora 25, hora sin zona horaria, etc.).
 */
export function parseIsoInstant(value: unknown): Date | null {
  if (typeof value !== 'string') {
    return null;
  }
  const match = ISO_INSTANT.exec(value);
  if (!match) {
    return null;
  }

  const [, y, mo, d, h = '0', mi = '0', s = '0', fraction = '', zone = 'Z'] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  const millis = Number(fraction.slice(0, 3).padEnd(3, '0'));

  let offsetMinutes = 0;
  if (zone !== 'Z' && zone !== 'z') {
    const digits = zone.replace(':', '');
    const offsetHours = Number(digits.slice(1, 3));
    const offsetRest = Number(digits.slice(3, 5));
    if (offsetHours > 23 || offsetRest > 59) {
      return null;
    }
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (offsetHours * 60 + offsetRest);
  }

  if (hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second, millis));
  // Comprueba que la fecha no se haya "desbordado" (mes 13, 30 de febrero, etc.).
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return new Date(date.getTime() - offsetMinutes * 60_000);
}
