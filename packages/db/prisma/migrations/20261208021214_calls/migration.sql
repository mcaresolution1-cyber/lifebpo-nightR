-- CreateEnum
CREATE TYPE "CallKind" AS ENUM ('AUDIO', 'VIDEO');

-- AlterEnum
ALTER TYPE "MessageKind" ADD VALUE 'CALL';

-- CreateTable
CREATE TABLE "calls" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "kind" "CallKind" NOT NULL,
    "startedById" TEXT NOT NULL,
    "messageId" UUID,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_participants" (
    "callId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),

    CONSTRAINT "call_participants_pkey" PRIMARY KEY ("callId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "calls_messageId_key" ON "calls"("messageId");

-- CreateIndex
CREATE INDEX "calls_conversationId_endedAt_idx" ON "calls"("conversationId", "endedAt");

-- CreateIndex
CREATE INDEX "calls_endedAt_startedAt_idx" ON "calls"("endedAt", "startedAt");

-- AddForeignKey
ALTER TABLE "calls" ADD CONSTRAINT "calls_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_participants" ADD CONSTRAINT "call_participants_callId_fkey" FOREIGN KEY ("callId") REFERENCES "calls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One active call per conversation.
CREATE UNIQUE INDEX "calls_one_active_per_conversation" ON "calls"("conversationId") WHERE "endedAt" IS NULL;
