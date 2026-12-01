import { z } from 'zod';

/** Variables de entorno que necesita la API. Se validan al arrancar. */
export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string({ error: 'es obligatoria' }).regex(/^postgres(ql)?:\/\/.+/, {
    error: 'debe ser una URL de PostgreSQL (postgresql://usuario:clave@host:puerto/base)',
  }),
  REDIS_URL: z
    .string()
    .regex(/^rediss?:\/\/.+/, {
      error: 'debe ser una URL de Redis (redis://host:puerto o redis://host:puerto/indice)',
    })
    .default('redis://localhost:6390'),
  API_PORT: z.coerce
    .number({ error: 'debe ser un número' })
    .int({ error: 'debe ser un número entero' })
    .min(1, { error: 'debe estar entre 1 y 65535' })
    .max(65535, { error: 'debe estar entre 1 y 65535' })
    .default(3201),
  CORS_ORIGIN: z
    .url({ error: 'debe ser una URL (por ejemplo, http://localhost:3200)' })
    .default('http://localhost:3200'),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Valida y normaliza el entorno. Lanza un error con un mensaje legible si falta algo
 * obligatorio o hay un valor inválido, de modo que la API no arranque mal configurada.
 *
 * Las variables vacías (`API_PORT=`) se tratan como ausentes.
 */
export function validateEnv(config: Record<string, unknown>): Env {
  const defined = Object.fromEntries(Object.entries(config).filter(([, value]) => value !== ''));
  const result = envSchema.safeParse(defined);
  if (result.success) {
    return result.data;
  }

  const problems = result.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(raíz)'}: ${issue.message}`)
    .join('\n');
  throw new Error(
    `Configuración de entorno inválida. Revisa el archivo .env de la raíz del monorepo (hay una plantilla en .env.example):\n${problems}`,
  );
}
