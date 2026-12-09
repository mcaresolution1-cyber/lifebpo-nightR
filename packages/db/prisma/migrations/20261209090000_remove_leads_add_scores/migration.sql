-- Leads, the do-not-call list and lead cards are removed. Lead cards carry customer names, so they are deleted.
DELETE FROM "messages" WHERE "kind" = 'LEAD';

DELETE FROM "permission_grants" WHERE "permission" IN ('lead.pii.view', 'lead.manage');

DROP TABLE "lead_events";
DROP TABLE "dnc_entries";
DROP TABLE "leads";
DROP TYPE "LeadEventKind";
DROP TYPE "LeadStage";
DROP TYPE "NumberCheckStatus";

-- MessageKind loses LEAD.
ALTER TYPE "MessageKind" RENAME TO "MessageKind_old";
CREATE TYPE "MessageKind" AS ENUM ('TEXT', 'SYSTEM', 'POLL', 'CALL');
ALTER TABLE "messages" ALTER COLUMN "kind" DROP DEFAULT;
ALTER TABLE "messages" ALTER COLUMN "kind" TYPE "MessageKind" USING ("kind"::text::"MessageKind");
ALTER TABLE "messages" ALTER COLUMN "kind" SET DEFAULT 'TEXT';
DROP TYPE "MessageKind_old";

-- Leaderboard measures are now entered results: sales and transfers. Existing targets carry over.
ALTER TYPE "TargetMetric" RENAME VALUE 'LEADS_CONVERTED' TO 'SALES';
ALTER TYPE "TargetMetric" RENAME VALUE 'LEADS_CREATED' TO 'TRANSFERS';

-- CreateTable
CREATE TABLE "scores" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "teamId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "metric" "TargetMetric" NOT NULL,
    "day" DATE NOT NULL,
    "value" INTEGER NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scores_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scores_teamId_metric_day_idx" ON "scores"("teamId", "metric", "day");

-- CreateIndex
CREATE UNIQUE INDEX "scores_teamId_userId_metric_day_key" ON "scores"("teamId", "userId", "metric", "day");

-- AddForeignKey
ALTER TABLE "scores" ADD CONSTRAINT "scores_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scores" ADD CONSTRAINT "scores_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scores" ADD CONSTRAINT "scores_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
