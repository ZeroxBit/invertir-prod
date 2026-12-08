/** Estado de un servicio del que depende la API. */
export type ServiceStatus = 'up' | 'down';

/**
 * Origen de las cotizaciones guardadas: `mock` son precios simulados de desarrollo
 * y `real` vienen de un proveedor de mercado.
 */
export type MarketDataKind = 'mock' | 'real';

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
  /**
   * Origen de las cotizaciones (`app_settings.market_data_kind`). La web lo usa para avisar de
   * que los precios son simulados. `null` si no se pudo leer (base de datos caída o sin valor
   * registrado). Opcional para no romper a quien construya un `HealthStatus` a mano.
   */
  marketDataKind?: MarketDataKind | null;
}
