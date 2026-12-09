-- One application per SSN in a workspace.
-- Any duplicates saved before this change keep their encrypted SSN; only the newer copies lose the
-- duplicate-check hash, so the unique index can be created. The oldest application keeps the SSN slot.
UPDATE "leads" l
SET "ssnIndex" = NULL
WHERE l."ssnIndex" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "leads" o
    WHERE o."workspaceId" = l."workspaceId"
      AND o."ssnIndex" = l."ssnIndex"
      AND (o."createdAt" < l."createdAt" OR (o."createdAt" = l."createdAt" AND o."id" < l."id"))
  );

-- DropIndex
DROP INDEX "leads_workspaceId_ssnIndex_idx";

-- CreateIndex
CREATE UNIQUE INDEX "leads_workspaceId_ssnIndex_key" ON "leads"("workspaceId", "ssnIndex");
