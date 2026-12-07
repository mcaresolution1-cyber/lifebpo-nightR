-- DropForeignKey
ALTER TABLE "invites" DROP CONSTRAINT "invites_invitedById_fkey";

-- AlterTable
ALTER TABLE "invites" ALTER COLUMN "invitedById" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "invites" ADD CONSTRAINT "invites_invitedById_fkey" FOREIGN KEY ("invitedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
