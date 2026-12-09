-- CreateTable
CREATE TABLE "saved_screens" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "params" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "saved_screens_pkey" PRIMARY KEY ("id")
);

-- ---------------------------------------------------------------------------
-- A mano (Prisma no sabe expresarlos): índice único sin distinguir mayúsculas y CHECK. Prisma no los
-- ve como deriva.
-- ---------------------------------------------------------------------------

-- Nombre único sin distinguir mayúsculas ("Dividendos" y "dividendos" son el mismo nombre).
CREATE UNIQUE INDEX "saved_screens_name_lower_key" ON "saved_screens" (lower("name"));

-- Nombre: de 1 a 60 caracteres (los mismos que `SAVED_SCREEN_NAME_MAX` de `@invertir/shared`), sin
-- espacios (ni otro blanco) al principio ni al final. `\S` es cualquier carácter que no sea un blanco:
-- exige que el primero y el último lo sean, y de paso rechaza el nombre vacío o solo de blancos.
ALTER TABLE "saved_screens" ADD CONSTRAINT "saved_screens_name_check"
    CHECK (char_length("name") BETWEEN 1 AND 60 AND "name" ~ '^\S(.*\S)?$');

-- Parámetros: como mucho 2000 caracteres (`SCREENER_PARAMS_MAX_LENGTH`) y sin «?» inicial. Pueden ser
-- vacíos: es el filtro por defecto, sin ningún criterio.
ALTER TABLE "saved_screens" ADD CONSTRAINT "saved_screens_params_check"
    CHECK (char_length("params") <= 2000 AND "params" NOT LIKE '?%');
