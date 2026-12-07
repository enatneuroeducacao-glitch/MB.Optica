-- Add a unique client request key to make sale creation idempotent.
ALTER TABLE "Sale" ADD COLUMN "idempotencyKey" TEXT;
CREATE UNIQUE INDEX "Sale_idempotencyKey_key" ON "Sale"("idempotencyKey");

-- The previous API assigned explicit numbers, which did not advance the native sequence.
-- Synchronize it once so future inserts using the database default continue after MAX(number).
SELECT setval(
  pg_get_serial_sequence('"Sale"', 'number'),
  COALESCE((SELECT MAX("number") FROM "Sale"), 1),
  EXISTS (SELECT 1 FROM "Sale")
);

-- Frame adaptation orders also used MAX(number)+1 in application code.
-- Align their native sequence before switching inserts to the database default.
SELECT setval(
  pg_get_serial_sequence('"FrameAdaptationOrder"', 'number'),
  COALESCE((SELECT MAX("number") FROM "FrameAdaptationOrder"), 1),
  EXISTS (SELECT 1 FROM "FrameAdaptationOrder")
);
