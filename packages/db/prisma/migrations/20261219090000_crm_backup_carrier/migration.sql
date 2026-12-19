-- Order of products in the carrier dropdown.
ALTER TABLE "crm_plans" ADD COLUMN     "sort" INTEGER NOT NULL DEFAULT 0;

-- The legacy CRM's standard carrier list is added to each workspace once (by the app, on first use).
ALTER TABLE "crm_settings" ADD COLUMN     "carriersSeeded" BOOLEAN NOT NULL DEFAULT false;

-- Backup carrier: recorded on the lead only, no application packet of its own.
ALTER TABLE "leads" ADD COLUMN     "backupPlanId" UUID;

ALTER TABLE "leads" ADD CONSTRAINT "leads_backupPlanId_fkey" FOREIGN KEY ("backupPlanId") REFERENCES "crm_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
