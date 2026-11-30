import { connection } from 'next/server';
import { describeApiHealth, getApiHealth } from '@/lib/api-health';
import { ApiStatusBadge } from './api-status-badge';

/**
 * Estado de la API consultado en el servidor en cada petición.
 * `getApiHealth` nunca lanza, así que un fallo de la API no rompe la página.
 */
export async function ApiStatus() {
  // Indica a Next que el resultado depende de la petición y no debe prerenderizarse en el build.
  await connection();
  const result = await getApiHealth();

  return <ApiStatusBadge state={result.state} label={describeApiHealth(result)} />;
}
