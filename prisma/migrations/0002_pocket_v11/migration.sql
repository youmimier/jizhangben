-- Pocket 1.1 Incremental Migration (Personal Finance OS)
-- Strictly additive on top of Pocket 1.0 (0001_init)

ALTER TYPE "AccountType" ADD VALUE IF NOT EXISTS 'LOAN';

DO $$ BEGIN
  CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'RELEASED', 'CANCELLED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "user_settings"
  ADD COLUMN IF NOT EXISTS "budget_warn_pct" INTEGER NOT NULL DEFAULT 70,
  ADD COLUMN IF NOT EXISTS "budget_alert_pct" INTEGER NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS "forecast_mode" TEXT NOT NULL DEFAULT 'conservative',
  ADD COLUMN IF NOT EXISTS "heat_mid_ratio" DOUBLE PRECISION NOT NULL DEFAULT 1.2,
  ADD COLUMN IF NOT EXISTS "heat_high_ratio" DOUBLE PRECISION NOT NULL DEFAULT 2.0;

ALTER TABLE "accounts"
  ADD COLUMN IF NOT EXISTS "is_liability" BOOLEAN NOT NULL DEFAULT false;

UPDATE "accounts" SET "is_liability" = true WHERE "type" = 'CREDIT';

ALTER TABLE "recurring_bills"
  ADD COLUMN IF NOT EXISTS "remind_days_before" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS "remind_enabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS "note" TEXT NOT NULL DEFAULT '';

ALTER TABLE "savings_goals"
  ADD COLUMN IF NOT EXISTS "deadline" DATE,
  ADD COLUMN IF NOT EXISTS "priority" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'ACTIVE';

CREATE TABLE IF NOT EXISTS "budget_adjustments" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "cycle_id" UUID NOT NULL,
  "from_category_id" UUID NOT NULL,
  "to_category_id" UUID NOT NULL,
  "amount_cents" BIGINT NOT NULL,
  "reason" TEXT NOT NULL DEFAULT '',
  "from_before_cents" BIGINT NOT NULL,
  "from_after_cents" BIGINT NOT NULL,
  "to_before_cents" BIGINT NOT NULL,
  "to_after_cents" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "budget_adjustments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "budget_adjustments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "budget_adjustments_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "budget_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "budget_adjustments_from_category_id_fkey" FOREIGN KEY ("from_category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "budget_adjustments_to_category_id_fkey" FOREIGN KEY ("to_category_id") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "budget_adjustments_user_id_cycle_id_idx" ON "budget_adjustments"("user_id", "cycle_id");

CREATE TABLE IF NOT EXISTS "fund_reservations" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "cycle_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "purpose" TEXT NOT NULL DEFAULT '',
  "amount_cents" BIGINT NOT NULL,
  "status" "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "cancelled_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "fund_reservations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "fund_reservations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "fund_reservations_cycle_id_fkey" FOREIGN KEY ("cycle_id") REFERENCES "budget_cycles"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "fund_reservations_user_id_cycle_id_idx" ON "fund_reservations"("user_id", "cycle_id");

CREATE TABLE IF NOT EXISTS "recurring_templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "user_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "type" "TransactionType" NOT NULL DEFAULT 'EXPENSE',
  "amount_cents" BIGINT NOT NULL,
  "category_id" UUID,
  "account_id" UUID NOT NULL,
  "to_account_id" UUID,
  "day_of_month" INTEGER NOT NULL DEFAULT 1,
  "note" TEXT NOT NULL DEFAULT '',
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recurring_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "recurring_templates_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "recurring_templates_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "recurring_templates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "recurring_templates_to_account_id_fkey" FOREIGN KEY ("to_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "recurring_templates_user_id_is_active_idx" ON "recurring_templates"("user_id", "is_active");
