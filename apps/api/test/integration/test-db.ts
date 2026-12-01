/**
 * Base de datos de los tests de integración de la API. Es propia (no es `invertir`, la de
 * desarrollo, ni `invertir_test_worker`, la del worker) y vive en el mismo contenedor de
 * PostgreSQL + TimescaleDB que levanta `docker compose`.
 */
export const TEST_DATABASE_NAME = 'invertir_test_api';

const HOST = 'localhost:5442';
const CREDENTIALS = 'invertir:invertir_dev';

/** URL con la que la API (y Prisma) se conectan a la base de datos de pruebas. */
export const TEST_DATABASE_URL = `postgresql://${CREDENTIALS}@${HOST}/${TEST_DATABASE_NAME}?schema=public`;

/** URL de la base `postgres` del mismo servidor, para poder crear la de pruebas. */
export const ADMIN_DATABASE_URL = `postgresql://${CREDENTIALS}@${HOST}/postgres?schema=public`;

/**
 * Zona horaria con la que se configura la base de datos de pruebas. Es distinta de UTC A
 * PROPÓSITO: el SQL de las velas (`time_bucket`, sumas de meses) no debe depender de la zona
 * horaria de la sesión de PostgreSQL, y así los tests lo comprueban.
 */
export const TEST_DATABASE_TIMEZONE = 'America/Mexico_City';

/**
 * Redis de los tests de integración: el MISMO contenedor que desarrollo, pero con el índice 2
 * (desarrollo usa el 0 y el worker, el 1). Los tests solo vacían ese índice.
 */
export const TEST_REDIS_DB = 2;
export const TEST_REDIS_URL = `redis://localhost:6390/${TEST_REDIS_DB}`;
