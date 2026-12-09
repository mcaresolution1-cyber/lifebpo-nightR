-- CreateEnum
CREATE TYPE "CrmRole" AS ENUM ('CLOSER', 'WRITER', 'LEADER', 'ADMIN', 'SUPER_ADMIN');

-- CreateEnum
CREATE TYPE "CrmAccessStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED', 'REVOKED');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('DRAFT', 'AWAITING_REVIEW', 'VERIFIED', 'CALL_AGAIN', 'CALLBACK', 'SCHEDULED_CALL', 'UNABLE_TO_CONTACT', 'NOT_INTERESTED', 'DEAL_CLOSED');

-- CreateTable
CREATE TABLE "crm_members" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "CrmRole" NOT NULL,
    "status" "CrmAccessStatus" NOT NULL DEFAULT 'PENDING',
    "teamId" UUID,
    "leaderId" TEXT,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "pinHash" TEXT,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_unlocks" (
    "id" UUID NOT NULL,
    "memberId" UUID NOT NULL,
    "sessionId" TEXT NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "crm_unlocks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_settings" (
    "workspaceId" UUID NOT NULL,
    "timeZone" TEXT NOT NULL DEFAULT 'America/New_York',
    "dayStartMinute" INTEGER NOT NULL DEFAULT 0,
    "idleMinutes" INTEGER NOT NULL DEFAULT 30,
    "codeTtlHours" INTEGER NOT NULL DEFAULT 72,
    "channelId" UUID,
    "celebrate" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_settings_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "crm_carriers" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_carriers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_plans" (
    "id" UUID NOT NULL,
    "carrierId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "planType" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "crm_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" TEXT NOT NULL,
    "workspaceId" UUID NOT NULL,
    "status" "LeadStatus" NOT NULL DEFAULT 'DRAFT',
    "closerId" TEXT NOT NULL,
    "writerId" TEXT,
    "teamId" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "clientName" TEXT NOT NULL DEFAULT '',
    "details" JSONB NOT NULL DEFAULT '{}',
    "secrets" TEXT,
    "ssnLast4" TEXT,
    "phoneLast4" TEXT,
    "routingLast4" TEXT,
    "accountLast4" TEXT,
    "phoneIndex" TEXT,
    "ssnIndex" TEXT,
    "carrierId" UUID,
    "planId" UUID,
    "faceAmountCents" INTEGER,
    "monthlyPremiumCents" INTEGER,
    "dncKey" TEXT,
    "dncType" TEXT,
    "dncSize" INTEGER,
    "followUpAt" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),
    "returnReason" TEXT,
    "submittedAt" TIMESTAMP(3),
    "assignedAt" TIMESTAMP(3),
    "outcomeAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "creditDay" DATE,
    "editingById" TEXT,
    "editingAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_events" (
    "id" UUID NOT NULL,
    "leadId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromStatus" "LeadStatus",
    "toStatus" "LeadStatus",
    "note" TEXT,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_comments" (
    "id" UUID NOT NULL,
    "leadId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "crm_members_workspaceId_role_idx" ON "crm_members"("workspaceId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "crm_members_workspaceId_userId_key" ON "crm_members"("workspaceId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "crm_unlocks_memberId_sessionId_key" ON "crm_unlocks"("memberId", "sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "crm_carriers_workspaceId_name_key" ON "crm_carriers"("workspaceId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "crm_plans_carrierId_name_key" ON "crm_plans"("carrierId", "name");

-- CreateIndex
CREATE INDEX "leads_workspaceId_status_updatedAt_idx" ON "leads"("workspaceId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "leads_workspaceId_closerId_idx" ON "leads"("workspaceId", "closerId");

-- CreateIndex
CREATE INDEX "leads_workspaceId_writerId_idx" ON "leads"("workspaceId", "writerId");

-- CreateIndex
CREATE INDEX "leads_workspaceId_teamId_idx" ON "leads"("workspaceId", "teamId");

-- CreateIndex
CREATE INDEX "leads_workspaceId_creditDay_idx" ON "leads"("workspaceId", "creditDay");

-- CreateIndex
CREATE INDEX "leads_workspaceId_phoneIndex_idx" ON "leads"("workspaceId", "phoneIndex");

-- CreateIndex
CREATE INDEX "leads_workspaceId_ssnIndex_idx" ON "leads"("workspaceId", "ssnIndex");

-- CreateIndex
CREATE INDEX "lead_events_leadId_createdAt_idx" ON "lead_events"("leadId", "createdAt");

-- CreateIndex
CREATE INDEX "lead_comments_leadId_createdAt_idx" ON "lead_comments"("leadId", "createdAt");

-- AddForeignKey
ALTER TABLE "crm_members" ADD CONSTRAINT "crm_members_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_members" ADD CONSTRAINT "crm_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_members" ADD CONSTRAINT "crm_members_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_unlocks" ADD CONSTRAINT "crm_unlocks_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "crm_members"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_settings" ADD CONSTRAINT "crm_settings_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_carriers" ADD CONSTRAINT "crm_carriers_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_plans" ADD CONSTRAINT "crm_plans_carrierId_fkey" FOREIGN KEY ("carrierId") REFERENCES "crm_carriers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_closerId_fkey" FOREIGN KEY ("closerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_writerId_fkey" FOREIGN KEY ("writerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_carrierId_fkey" FOREIGN KEY ("carrierId") REFERENCES "crm_carriers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_planId_fkey" FOREIGN KEY ("planId") REFERENCES "crm_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_events" ADD CONSTRAINT "lead_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_comments" ADD CONSTRAINT "lead_comments_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_comments" ADD CONSTRAINT "lead_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- The lead history is append-only.
CREATE OR REPLACE FUNCTION lead_events_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "leads" WHERE "id" = OLD."leadId") THEN
    RETURN OLD; -- the lead itself is being deleted (workspace removal cascades)
  END IF;
  RAISE EXCEPTION 'lead_events is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER lead_events_no_update BEFORE UPDATE ON "lead_events"
  FOR EACH ROW EXECUTE FUNCTION lead_events_immutable();
CREATE TRIGGER lead_events_no_delete BEFORE DELETE ON "lead_events"
  FOR EACH ROW EXECUTE FUNCTION lead_events_immutable();
