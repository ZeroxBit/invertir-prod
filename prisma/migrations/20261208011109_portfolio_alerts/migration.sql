-- CreateEnum
CREATE TYPE "transaction_type" AS ENUM ('buy', 'sell', 'dividend', 'split');

-- CreateEnum
CREATE TYPE "alert_kind" AS ENUM ('price', 'change_percent', 'rsi', 'sma');

-- CreateEnum
CREATE TYPE "alert_direction" AS ENUM ('above', 'below');

-- CreateEnum
CREATE TYPE "alert_status" AS ENUM ('active', 'paused', 'triggered');

-- CreateTable
CREATE TABLE "transactions" (
    "id" SERIAL NOT NULL,
    "instrument_id" INTEGER NOT NULL,
    "type" "transaction_type" NOT NULL,
    "trade_date" DATE NOT NULL,
    "quantity" DECIMAL(24,10),
    "price" DECIMAL(20,8),
    "amount" DECIMAL(20,8),
    "fee" DECIMAL(20,8) NOT NULL DEFAULT 0,
    "split_from" INTEGER,
    "split_to" INTEGER,
    "fx_rate" DECIMAL(20,10),
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "alerts" (
    "id" SERIAL NOT NULL,
    "instrument_id" INTEGER NOT NULL,
    "kind" "alert_kind" NOT NULL,
    "direction" "alert_direction" NOT NULL,
    "threshold" DECIMAL(20,8),
    "period" INTEGER,
    "status" "alert_status" NOT NULL DEFAULT 'active',
    "armed" BOOLEAN NOT NULL DEFAULT true,
    "armed_after_session" DATE,
    "note" VARCHAR(200),
    "last_value" DOUBLE PRECISION,
    "last_evaluated_at" TIMESTAMPTZ(3),
    "triggered_at" TIMESTAMPTZ(3),
    "triggered_value" DOUBLE PRECISION,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" SERIAL NOT NULL,
    "alert_id" INTEGER,
    "instrument_id" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(3),

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "transactions_instrument_id_trade_date_idx" ON "transactions"("instrument_id", "trade_date");

-- CreateIndex
CREATE INDEX "transactions_trade_date_idx" ON "transactions"("trade_date");

-- CreateIndex
CREATE INDEX "alerts_instrument_id_status_idx" ON "alerts"("instrument_id", "status");

-- CreateIndex
CREATE INDEX "notifications_created_at_idx" ON "notifications"("created_at");

-- CreateIndex
CREATE INDEX "notifications_read_at_idx" ON "notifications"("read_at");

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_alert_id_fkey" FOREIGN KEY ("alert_id") REFERENCES "alerts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- CHECK a mano (Prisma no sabe expresarlos). Garantizan en la BD lo que la API ya valida, para que
-- una operación o una alerta incoherente no pueda entrar ni por un INSERT directo. Prisma no los ve
-- como deriva.
--
-- Cada condición usa la forma `tipo <> 'x' OR (...)` y comprueba `IS NOT NULL` antes de comparar: un
-- CHECK que da NULL (por ejemplo, `NULL > 0`) se APRUEBA, y así se colaría un valor que falta.
-- ---------------------------------------------------------------------------

-- Operaciones: la comisión (o retención) nunca es negativa.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_fee_check"
    CHECK ("fee" >= 0);

-- Operaciones: el tipo de cambio manual, si existe, es positivo.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_fx_rate_check"
    CHECK ("fx_rate" IS NULL OR "fx_rate" > 0);

-- Compra y venta: cantidad > 0 y precio >= 0; sin importe ni split.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_buy_sell_check"
    CHECK (
        "type" NOT IN ('buy', 'sell')
        OR (
            "quantity" IS NOT NULL AND "quantity" > 0
            AND "price" IS NOT NULL AND "price" >= 0
            AND "amount" IS NULL
            AND "split_from" IS NULL AND "split_to" IS NULL
        )
    );

-- Dividendo: importe total > 0; sin cantidad, precio ni split.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_dividend_check"
    CHECK (
        "type" <> 'dividend'
        OR (
            "amount" IS NOT NULL AND "amount" > 0
            AND "quantity" IS NULL AND "price" IS NULL
            AND "split_from" IS NULL AND "split_to" IS NULL
        )
    );

-- Split: de N a M acciones (ambos > 0 y distintos); sin cantidad, precio ni importe, y sin comisión.
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_split_check"
    CHECK (
        "type" <> 'split'
        OR (
            "split_from" IS NOT NULL AND "split_from" > 0
            AND "split_to" IS NOT NULL AND "split_to" > 0
            AND "split_from" <> "split_to"
            AND "quantity" IS NULL AND "price" IS NULL AND "amount" IS NULL
            AND "fee" = 0
        )
    );

-- Alertas de precio: umbral > 0 y sin periodo.
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_price_check"
    CHECK (
        "kind" <> 'price'
        OR ("threshold" IS NOT NULL AND "threshold" > 0 AND "period" IS NULL)
    );

-- Alertas de cambio % del día: el umbral lleva signo (por encima > 0, por debajo < 0); sin periodo.
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_change_percent_check"
    CHECK (
        "kind" <> 'change_percent'
        OR (
            "threshold" IS NOT NULL AND "period" IS NULL
            AND (
                ("direction" = 'above' AND "threshold" > 0)
                OR ("direction" = 'below' AND "threshold" < 0)
            )
        )
    );

-- Alertas de RSI: nivel entre 0 y 100 (exclusivos) y periodo 14.
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_rsi_check"
    CHECK (
        "kind" <> 'rsi'
        OR (
            "threshold" IS NOT NULL AND "threshold" > 0 AND "threshold" < 100
            AND "period" IS NOT NULL AND "period" = 14
        )
    );

-- Alertas de media móvil: sin umbral y con periodo de 20, 50, 100 o 200 sesiones.
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_sma_check"
    CHECK (
        "kind" <> 'sma'
        OR ("threshold" IS NULL AND "period" IS NOT NULL AND "period" IN (20, 50, 100, 200))
    );

-- Alertas: `armed_after_session` solo existe en las de cambio % sin armar.
ALTER TABLE "alerts" ADD CONSTRAINT "alerts_armed_after_session_check"
    CHECK (
        "armed_after_session" IS NULL
        OR ("kind" = 'change_percent' AND "armed" = false)
    );
