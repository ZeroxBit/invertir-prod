-- CreateEnum
CREATE TYPE "earnings_hour" AS ENUM ('bmo', 'dmh', 'amc');

-- CreateEnum
CREATE TYPE "calendar_state" AS ENUM ('pending', 'loading', 'ready', 'unavailable', 'error');

-- CreateTable
CREATE TABLE "earnings_calendar" (
    "symbol" TEXT NOT NULL,
    "report_date" DATE NOT NULL,
    "hour" "earnings_hour",
    "fiscal_year" INTEGER,
    "fiscal_quarter" INTEGER,
    "eps_estimate" DOUBLE PRECISION,
    "eps_actual" DOUBLE PRECISION,
    "revenue_estimate" DOUBLE PRECISION,
    "revenue_actual" DOUBLE PRECISION,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "earnings_calendar_pkey" PRIMARY KEY ("symbol","report_date")
);

-- CreateTable
CREATE TABLE "earnings_calendar_sync" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "status" "calendar_state" NOT NULL DEFAULT 'pending',
    "message" TEXT,
    "fetched_at" TIMESTAMPTZ(3),
    "covered_from" DATE,
    "covered_to" DATE,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "earnings_calendar_sync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "earnings_calendar_report_date_idx" ON "earnings_calendar"("report_date");

-- ---------------------------------------------------------------------------
-- CHECK a mano (Prisma no sabe expresarlos). Garantizan en la BD lo que la descarga ya limpia, para
-- que una fila mal formada no pueda entrar ni por un INSERT directo. Prisma no los ve como deriva.
--
-- Los CHECK de columnas que admiten NULL lo contemplan de forma explícita (`IS NULL OR ...`): un CHECK
-- que da NULL se APRUEBA. Y los números usan `abs(x) < 'Infinity'`: PostgreSQL admite NaN e infinitos
-- en `double precision`, y NaN es MAYOR que cualquier número, así que `NaN < 'Infinity'` es falso: una
-- sola comparación rechaza NaN, +Infinity y -Infinity.
-- ---------------------------------------------------------------------------

-- Símbolo: el mismo patrón que `isValidSymbol` de `@invertir/shared` (mayúsculas, de 1 a 20
-- caracteres, empieza por letra o dígito y sin la secuencia `..`).
ALTER TABLE "earnings_calendar" ADD CONSTRAINT "earnings_calendar_symbol_check"
    CHECK ("symbol" ~ '^[A-Z0-9][A-Z0-9./-]{0,19}$' AND "symbol" NOT LIKE '%..%');

-- Periodo fiscal: trimestre de 1 a 4 y año de 1990 a 2100 (nulos permitidos).
ALTER TABLE "earnings_calendar" ADD CONSTRAINT "earnings_calendar_fiscal_quarter_check"
    CHECK ("fiscal_quarter" IS NULL OR "fiscal_quarter" BETWEEN 1 AND 4);

ALTER TABLE "earnings_calendar" ADD CONSTRAINT "earnings_calendar_fiscal_year_check"
    CHECK ("fiscal_year" IS NULL OR "fiscal_year" BETWEEN 1990 AND 2100);

-- BPA: finito (puede ser negativo).
ALTER TABLE "earnings_calendar" ADD CONSTRAINT "earnings_calendar_eps_check"
    CHECK (
        ("eps_estimate" IS NULL OR abs("eps_estimate") < 'Infinity'::double precision)
        AND ("eps_actual" IS NULL OR abs("eps_actual") < 'Infinity'::double precision)
    );

-- Ingresos (en dólares): finitos y mayores o iguales que cero.
ALTER TABLE "earnings_calendar" ADD CONSTRAINT "earnings_calendar_revenue_check"
    CHECK (
        ("revenue_estimate" IS NULL
            OR ("revenue_estimate" >= 0 AND "revenue_estimate" < 'Infinity'::double precision))
        AND ("revenue_actual" IS NULL
            OR ("revenue_actual" >= 0 AND "revenue_actual" < 'Infinity'::double precision))
    );

-- Estado de la descarga: una sola fila.
ALTER TABLE "earnings_calendar_sync" ADD CONSTRAINT "earnings_calendar_sync_id_check"
    CHECK ("id" = 1);

-- Estado de la descarga: el rango cubierto tiene sentido (nulos permitidos).
ALTER TABLE "earnings_calendar_sync" ADD CONSTRAINT "earnings_calendar_sync_covered_check"
    CHECK ("covered_from" IS NULL OR "covered_to" IS NULL OR "covered_from" <= "covered_to");
