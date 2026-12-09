-- CreateEnum
CREATE TYPE "ConsentDecision" AS ENUM ('AGREED', 'DECLINED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "RawAccessReason" AS ENUM ('PERFORMANCE_REVIEW', 'DISPUTE', 'INVESTIGATION', 'OTHER');

-- AlterTable
ALTER TABLE "attendance_breaks" ADD COLUMN     "breakTypeId" UUID,
ADD COLUMN     "maxMinutes" INTEGER,
ADD COLUMN     "paid" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "typeName" TEXT;

-- CreateTable
CREATE TABLE "break_types" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "paid" BOOLEAN NOT NULL DEFAULT false,
    "maxMinutes" INTEGER NOT NULL DEFAULT 30,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "break_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "monitoring_policies" (
    "workspaceId" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "captureMinutes" INTEGER NOT NULL DEFAULT 10,
    "idleMinutes" INTEGER NOT NULL DEFAULT 5,
    "retentionDays" INTEGER NOT NULL DEFAULT 30,
    "rawAccessLeads" BOOLEAN NOT NULL DEFAULT false,
    "rawAccessAdmins" BOOLEAN NOT NULL DEFAULT false,
    "monitoredRoles" "Role"[] DEFAULT ARRAY['AGENT']::"Role"[],
    "termsVersion" INTEGER NOT NULL DEFAULT 1,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "monitoring_policies_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "monitoring_consents" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "termsVersion" INTEGER NOT NULL,
    "decision" "ConsentDecision" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "monitoring_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_samples" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "attendanceId" UUID NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "surface" TEXT NOT NULL DEFAULT '',
    "fileKey" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "deleteAfter" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "activity_samples_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_hours" (
    "workspaceId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "hour" TIMESTAMP(3) NOT NULL,
    "activeSeconds" INTEGER NOT NULL DEFAULT 0,
    "idleSeconds" INTEGER NOT NULL DEFAULT 0,
    "unsharedSeconds" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "activity_hours_pkey" PRIMARY KEY ("workspaceId","userId","hour")
);

-- CreateTable
CREATE TABLE "monitor_statuses" (
    "workspaceId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "lastTickAt" TIMESTAMP(3) NOT NULL,
    "idle" BOOLEAN NOT NULL DEFAULT false,
    "sharing" BOOLEAN NOT NULL DEFAULT false,
    "idleSource" TEXT NOT NULL DEFAULT 'page',

    CONSTRAINT "monitor_statuses_pkey" PRIMARY KEY ("workspaceId","userId")
);

-- CreateTable
CREATE TABLE "raw_access_grants" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "viewerId" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "reason" "RawAccessReason" NOT NULL,
    "details" TEXT NOT NULL,
    "fromAt" TIMESTAMP(3) NOT NULL,
    "toAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "raw_access_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raw_access_views" (
    "id" UUID NOT NULL,
    "grantId" UUID NOT NULL,
    "sampleId" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "raw_access_views_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "break_types_workspaceId_name_key" ON "break_types"("workspaceId", "name");

-- CreateIndex
CREATE INDEX "monitoring_consents_workspaceId_userId_at_idx" ON "monitoring_consents"("workspaceId", "userId", "at");

-- CreateIndex
CREATE INDEX "activity_samples_workspaceId_userId_capturedAt_idx" ON "activity_samples"("workspaceId", "userId", "capturedAt");

-- CreateIndex
CREATE INDEX "activity_samples_deleteAfter_idx" ON "activity_samples"("deleteAfter");

-- CreateIndex
CREATE INDEX "raw_access_grants_workspaceId_subjectId_createdAt_idx" ON "raw_access_grants"("workspaceId", "subjectId", "createdAt");

-- CreateIndex
CREATE INDEX "raw_access_grants_workspaceId_viewerId_createdAt_idx" ON "raw_access_grants"("workspaceId", "viewerId", "createdAt");

-- CreateIndex
CREATE INDEX "raw_access_views_grantId_idx" ON "raw_access_views"("grantId");

-- AddForeignKey
ALTER TABLE "break_types" ADD CONSTRAINT "break_types_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_policies" ADD CONSTRAINT "monitoring_policies_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitoring_consents" ADD CONSTRAINT "monitoring_consents_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_samples" ADD CONSTRAINT "activity_samples_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_hours" ADD CONSTRAINT "activity_hours_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "monitor_statuses" ADD CONSTRAINT "monitor_statuses_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_access_grants" ADD CONSTRAINT "raw_access_grants_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_access_views" ADD CONSTRAINT "raw_access_views_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "raw_access_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Consent decisions and records of who opened someone's screenshots are append-only: they can only go away
-- with the workspace (or grant) they belong to.
CREATE OR REPLACE FUNCTION monitoring_workspace_records_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = OLD."workspaceId") THEN
    RETURN OLD; -- the workspace itself is being deleted
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION raw_access_views_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "raw_access_grants" WHERE "id" = OLD."grantId") THEN
    RETURN OLD; -- the grant itself is being deleted (with its workspace)
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER monitoring_consents_append_only BEFORE UPDATE OR DELETE ON "monitoring_consents"
  FOR EACH ROW EXECUTE FUNCTION monitoring_workspace_records_immutable();
CREATE TRIGGER raw_access_grants_append_only BEFORE UPDATE OR DELETE ON "raw_access_grants"
  FOR EACH ROW EXECUTE FUNCTION monitoring_workspace_records_immutable();
CREATE TRIGGER raw_access_views_append_only BEFORE UPDATE OR DELETE ON "raw_access_views"
  FOR EACH ROW EXECUTE FUNCTION raw_access_views_immutable();
