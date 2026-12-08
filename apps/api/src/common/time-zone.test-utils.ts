import { afterAll, beforeAll } from 'vitest';

/**
 * Fija la zona horaria del proceso (`TZ`) mientras dura el archivo de tests y la restaura al acabar.
 * La API decide "hoy" con la zona del sistema, así que los tests que dependen de la fecha no deben
 * depender de la máquina donde se ejecutan.
 */
export function useTimeZone(timeZone: string): void {
  let previous: string | undefined;
  beforeAll(() => {
    previous = process.env['TZ'];
    process.env['TZ'] = timeZone;
  });
  afterAll(() => {
    if (previous === undefined) delete process.env['TZ'];
    else process.env['TZ'] = previous;
  });
}
