ALTER TABLE "AccountSettlement" ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "AccountSettlement_idempotencyKey_key"
ON "AccountSettlement"("idempotencyKey");
