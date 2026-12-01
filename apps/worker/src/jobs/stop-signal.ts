/**
 * Indicador de apagado compartido: los handlers lo consultan entre símbolos para terminar rápido el
 * job en curso cuando llega SIGINT o SIGTERM, en lugar de seguir pidiendo datos al proveedor.
 */
export class StopSignal {
  private stopping = false;

  get requested(): boolean {
    return this.stopping;
  }

  request(): void {
    this.stopping = true;
  }
}
