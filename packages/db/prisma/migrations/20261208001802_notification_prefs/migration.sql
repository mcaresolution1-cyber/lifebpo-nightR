-- CreateEnum
CREATE TYPE "NotifyLevel" AS ENUM ('DEFAULT', 'ALL', 'MENTIONS', 'NONE');

-- CreateEnum
CREATE TYPE "DigestFrequency" AS ENUM ('OFF', 'HOURLY', 'DAILY');

-- AlterTable
ALTER TABLE "conversation_members" ADD COLUMN     "mutedUntil" TIMESTAMP(3),
ADD COLUMN     "notifyLevel" "NotifyLevel" NOT NULL DEFAULT 'DEFAULT';

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "statusEmoji" TEXT,
ADD COLUMN     "statusExpiresAt" TIMESTAMP(3),
ADD COLUMN     "statusText" TEXT;

-- CreateTable
CREATE TABLE "notification_prefs" (
    "userId" TEXT NOT NULL,
    "desktop" BOOLEAN NOT NULL DEFAULT true,
    "sound" TEXT NOT NULL DEFAULT 'chime',
    "dndEnabled" BOOLEAN NOT NULL DEFAULT false,
    "dndStart" TEXT NOT NULL DEFAULT '22:00',
    "dndEnd" TEXT NOT NULL DEFAULT '07:00',
    "dndDays" INTEGER[] DEFAULT ARRAY[0, 1, 2, 3, 4, 5, 6]::INTEGER[],
    "dndUntil" TIMESTAMP(3),
    "emailDigest" "DigestFrequency" NOT NULL DEFAULT 'OFF',
    "digestSentAt" TIMESTAMP(3),
    "watchUserIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_prefs_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_userId_idx" ON "push_subscriptions"("userId");

-- AddForeignKey
ALTER TABLE "notification_prefs" ADD CONSTRAINT "notification_prefs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
