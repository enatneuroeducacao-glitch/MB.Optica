-- SaleItem.productId references Product by its globally unique primary key.
-- Tenant ownership is enforced by the sales API before the transaction writes.
-- This supports legacy products with organizationId NULL without weakening sale ownership.
ALTER TABLE "SaleItem"
  DROP CONSTRAINT IF EXISTS "SaleItem_productId_org_fkey";
