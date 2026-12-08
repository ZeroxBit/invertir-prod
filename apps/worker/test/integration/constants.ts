import { redisChannels } from '../../src/redis/redis-options';

/**
 * Recursos EXCLUSIVOS de las pruebas de integración del worker. No uses la BD de desarrollo
 * (`invertir`), la de las pruebas de la API (`invertir_test_api`) ni el índice 0 de Redis.
 */
export const TEST_DB_NAME = 'invertir_test_worker';
export const ADMIN_DATABASE_URL = 'postgresql://invertir:invertir_dev@localhost:5442/postgres';
export const TEST_DATABASE_URL = `postgresql://invertir:invertir_dev@localhost:5442/${TEST_DB_NAME}?schema=public`;
export const TEST_REDIS_URL = 'redis://localhost:6390/1';
export const TEST_REDIS_DB = 1;

/**
 * Canales de pub/sub del índice 1. El pub/sub de Redis no distingue índices: los nombres con sufijo
 * (`quotes:db1`...) son lo que impide que estas pruebas hablen con la app de desarrollo (índice 0).
 */
export const TEST_CHANNELS = redisChannels(TEST_REDIS_URL);
