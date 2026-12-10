-- Legacy products are intentionally organizationId = NULL during the additive tenant rollout.
-- OpticalOrderItem still keeps its composite FK to OpticalOrder, while productId
-- references Product by its globally unique primary key. API validation enforces
-- tenant visibility (active organization or legacy NULL rows for the owner instance).
ALTER TABLE "OpticalOrderItem"
  DROP CONSTRAINT IF EXISTS "OpticalOrderItem_productId_org_fkey";
