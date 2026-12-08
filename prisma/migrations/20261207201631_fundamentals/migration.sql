-- CreateEnum
CREATE TYPE "period_type" AS ENUM ('annual', 'quarter');

-- CreateEnum
CREATE TYPE "fundamentals_state" AS ENUM ('pending', 'loading', 'ready', 'unavailable', 'error');

-- CreateTable
CREATE TABLE "company_profiles" (
    "instrument_id" INTEGER NOT NULL,
    "cik" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "sic_code" TEXT,
    "sic_description" TEXT,
    "industry" TEXT,
    "fiscal_year_end" TEXT,
    "state_of_incorporation" TEXT,
    "website" TEXT,
    "ipo_date" DATE,
    "shares_outstanding" DOUBLE PRECISION,
    "market_cap" DOUBLE PRECISION,
    "beta" DOUBLE PRECISION,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_profiles_pkey" PRIMARY KEY ("instrument_id")
);

-- CreateTable
CREATE TABLE "financial_statements" (
    "instrument_id" INTEGER NOT NULL,
    "period_type" "period_type" NOT NULL,
    "period_end" DATE NOT NULL,
    "fiscal_year" INTEGER NOT NULL,
    "fiscal_period" TEXT NOT NULL,
    "form" TEXT,
    "filed_at" TIMESTAMPTZ(3),
    "accession" TEXT,
    "derived" BOOLEAN NOT NULL DEFAULT false,
    "data" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_statements_pkey" PRIMARY KEY ("instrument_id","period_type","period_end")
);

-- CreateTable
CREATE TABLE "earnings_reports" (
    "instrument_id" INTEGER NOT NULL,
    "fiscal_year" INTEGER NOT NULL,
    "fiscal_quarter" INTEGER NOT NULL,
    "period_end" DATE,
    "report_date" DATE,
    "eps_actual" DOUBLE PRECISION,
    "eps_estimate" DOUBLE PRECISION,
    "revenue_actual" DOUBLE PRECISION,
    "revenue_estimate" DOUBLE PRECISION,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "earnings_reports_pkey" PRIMARY KEY ("instrument_id","fiscal_year","fiscal_quarter")
);

-- CreateTable
CREATE TABLE "analyst_recommendations" (
    "instrument_id" INTEGER NOT NULL,
    "period" DATE NOT NULL,
    "strong_buy" INTEGER NOT NULL,
    "buy" INTEGER NOT NULL,
    "hold" INTEGER NOT NULL,
    "sell" INTEGER NOT NULL,
    "strong_sell" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analyst_recommendations_pkey" PRIMARY KEY ("instrument_id","period")
);

-- CreateTable
CREATE TABLE "fundamentals_status" (
    "instrument_id" INTEGER NOT NULL,
    "status" "fundamentals_state" NOT NULL DEFAULT 'pending',
    "message" TEXT,
    "requested_at" TIMESTAMPTZ(3),
    "sec_fetched_at" TIMESTAMPTZ(3),
    "finnhub_fetched_at" TIMESTAMPTZ(3),
    "last_filed_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fundamentals_status_pkey" PRIMARY KEY ("instrument_id")
);

-- AddForeignKey
ALTER TABLE "company_profiles" ADD CONSTRAINT "company_profiles_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_statements" ADD CONSTRAINT "financial_statements_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "earnings_reports" ADD CONSTRAINT "earnings_reports_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analyst_recommendations" ADD CONSTRAINT "analyst_recommendations_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fundamentals_status" ADD CONSTRAINT "fundamentals_status_instrument_id_fkey" FOREIGN KEY ("instrument_id") REFERENCES "instruments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
