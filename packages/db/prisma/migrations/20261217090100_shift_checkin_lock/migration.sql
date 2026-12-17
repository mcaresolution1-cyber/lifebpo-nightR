-- New shifts default to a 15-minute grace period before a check-in counts as late.
ALTER TABLE "shifts" ALTER COLUMN "graceMinutes" SET DEFAULT 15;

-- Post-shift lock: extensions and early unlocks by HR or an admin.
ALTER TABLE "attendance" ADD COLUMN "lockExtendedUntil" TIMESTAMP(3),
ADD COLUMN "lockReleasedAt" TIMESTAMP(3),
ADD COLUMN "lockReleasedById" TEXT;

-- Shift-start and late check-in notices already sent.
CREATE TABLE "shift_notices" (
    "id" UUID NOT NULL,
    "workspaceId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" TEXT NOT NULL,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_notices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "shift_notices_workspaceId_userId_date_kind_key" ON "shift_notices"("workspaceId", "userId", "date", "kind");
CREATE INDEX "shift_notices_sentAt_idx" ON "shift_notices"("sentAt");
