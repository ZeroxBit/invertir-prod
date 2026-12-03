/**
 * Agrupa avisos que llegan seguidos en una sola ejecución: el primer aviso abre una ventana de
 * `windowMs` y, al cerrarse, se ejecuta `run` UNA vez con los motivos acumulados. Si llegan avisos
 * mientras `run` está en curso, se ejecuta otra vez al terminar (con solo esos avisos). Nunca hay
 * dos ejecuciones a la vez y `run` no debe lanzar (lo que lance se pasa a `onError`).
 */
export class Coalescer {
  private pending: string[] = [];
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private closed = false;

  constructor(
    private readonly run: (reasons: string[]) => Promise<void>,
    private readonly windowMs: number,
    private readonly onError: (error: unknown) => void = () => undefined,
  ) {}

  /** Registra un aviso. */
  trigger(reason: string): void {
    if (this.closed) return;
    this.pending.push(reason);
    if (this.timer === undefined && this.running === undefined) {
      this.timer = setTimeout(() => this.fire(), this.windowMs);
    }
  }

  /** Cancela lo pendiente y espera a que termine la ejecución en curso. */
  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = [];
    await this.running;
  }

  private fire(): void {
    this.timer = undefined;
    const reasons = this.pending;
    this.pending = [];
    if (reasons.length === 0) return;
    this.running = this.run(reasons)
      .catch((error: unknown) => this.onError(error))
      .finally(() => {
        this.running = undefined;
        // Avisos que llegaron durante la ejecución: otra ventana completa.
        if (this.pending.length > 0 && !this.closed) {
          this.timer = setTimeout(() => this.fire(), this.windowMs);
        }
      });
  }
}
