-- AlterTable
ALTER TABLE "conversations" ADD COLUMN     "restrictDownload" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "restrictForward" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "retentionDays" INTEGER;

-- AlterTable
ALTER TABLE "invites" ADD COLUMN     "profile" JSONB;

-- AlterTable
ALTER TABLE "workspaces" ADD COLUMN     "ipAllowlist" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "retentionDays" INTEGER;
