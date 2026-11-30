-- Scripts de inicialización de PostgreSQL.
-- Importante: los archivos de /docker-entrypoint-initdb.d solo se ejecutan
-- la primera vez que se crea el volumen de datos (db-data), es decir, cuando
-- el directorio de datos está vacío. Si el volumen ya existe, no se vuelven a
-- ejecutar; para reaplicarlos hay que recrear el volumen o ejecutar el SQL a mano.

CREATE EXTENSION IF NOT EXISTS timescaledb;
