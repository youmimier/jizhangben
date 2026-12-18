-- Pocket 1.2 Incremental Migration: Safety Buffer Line
ALTER TABLE "user_settings"
  ADD COLUMN IF NOT EXISTS "safety_line_cents" BIGINT NOT NULL DEFAULT 50000;
