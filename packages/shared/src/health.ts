/** Estado de un servicio del que depende la API. */
export type ServiceStatus = 'up' | 'down';

/**
 * Respuesta de `GET /health` de la API.
 *
 * `status` es `ok` si todos los servicios están `up` y `degraded` en caso contrario.
 * Para añadir un servicio nuevo basta con ampliar `services`.
 */
export interface HealthStatus {
  /** Estado global de la API. */
  status: 'ok' | 'degraded';
  /** Fecha de la comprobación, en formato ISO 8601. */
  timestamp: string;
  /** Segundos transcurridos desde que arrancó la API. */
  uptimeSeconds: number;
  /** Estado de cada servicio del que depende la API. */
  services: {
    /** PostgreSQL (con TimescaleDB). */
    database: ServiceStatus;
    /** Redis: caché de cotizaciones y pub/sub de tiempo real. */
    redis: ServiceStatus;
  };
}
