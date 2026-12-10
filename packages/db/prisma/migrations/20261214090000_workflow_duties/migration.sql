-- CreateEnum
CREATE TYPE "WorkflowDutyKind" AS ENUM ('HR', 'IT', 'FINANCE');

-- CreateTable
CREATE TABLE "workflow_duties" (
    "workspaceId" UUID NOT NULL,
    "duty" "WorkflowDutyKind" NOT NULL,
    "userId" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_duties_pkey" PRIMARY KEY ("workspaceId","duty","userId")
);

-- CreateIndex
CREATE INDEX "workflow_duties_userId_idx" ON "workflow_duties"("userId");

-- AddForeignKey
ALTER TABLE "workflow_duties" ADD CONSTRAINT "workflow_duties_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_duties" ADD CONSTRAINT "workflow_duties_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Starter workflows named their HR, IT and Finance steps "X (Admin)" and sent them to any Admin. They become duty steps,
-- which go to the people an admin assigns to that duty (and to Owners and Admins until someone is assigned).
-- Requests already in flight keep the steps they were sent with.
UPDATE "workflow_templates" t
SET "steps" = (
  SELECT jsonb_agg(
    CASE
      WHEN e->>'kind' = 'role' AND e->>'name' IN ('HR (Admin)', 'IT (Admin)', 'Finance (Admin)') THEN jsonb_build_object(
        'kind', 'duty',
        'duty', CASE e->>'name' WHEN 'HR (Admin)' THEN 'HR' WHEN 'IT (Admin)' THEN 'IT' ELSE 'FINANCE' END,
        'name', CASE e->>'name' WHEN 'HR (Admin)' THEN 'HR' WHEN 'IT (Admin)' THEN 'IT' ELSE 'Finance' END
      )
      ELSE e
    END
    ORDER BY i
  )
  FROM jsonb_array_elements(t."steps") WITH ORDINALITY AS x(e, i)
),
"description" = replace(t."description", 'then HR (Admin).', 'then HR.')
WHERE jsonb_typeof(t."steps") = 'array'
  AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(t."steps") e
    WHERE e->>'kind' = 'role' AND e->>'name' IN ('HR (Admin)', 'IT (Admin)', 'Finance (Admin)')
  );
