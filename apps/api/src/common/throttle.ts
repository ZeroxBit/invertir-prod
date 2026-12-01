/**
 * Envuelve una función para que, como mucho, se ejecute una vez por intervalo. Sirve para los
 * errores de conexión, que ioredis emite en cada reintento (varias veces por segundo) y que no
 * deben llenar el log.
 */
export function throttle<A extends unknown[]>(
  fn: (...args: A) => void,
  intervalMs: number,
  now: () => number = Date.now,
): (...args: A) => void {
  let last = Number.NEGATIVE_INFINITY;
  return (...args: A) => {
    const current = now();
    if (current - last < intervalMs) return;
    last = current;
    fn(...args);
  };
}
