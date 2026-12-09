-- One application per phone number in a workspace.
-- Any duplicates saved before this change keep their phone number; only the newer copies lose the
-- duplicate-check hash, so the unique index can be created. The oldest application keeps the number.
UPDATE "leads" l
SET "phoneIndex" = NULL
WHERE l."phoneIndex" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "leads" o
    WHERE o."workspaceId" = l."workspaceId"
      AND o."phoneIndex" = l."phoneIndex"
      AND (o."createdAt" < l."createdAt" OR (o."createdAt" = l."createdAt" AND o."id" < l."id"))
  );

-- DropIndex
DROP INDEX "leads_workspaceId_phoneIndex_idx";

-- CreateIndex
CREATE UNIQUE INDEX "leads_workspaceId_phoneIndex_key" ON "leads"("workspaceId", "phoneIndex");
