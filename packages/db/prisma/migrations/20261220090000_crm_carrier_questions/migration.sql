-- CreateEnum
CREATE TYPE "CrmQuestionKind" AS ENUM ('YES_NO', 'TEXT', 'LONG_TEXT', 'NUMBER', 'DATE', 'CHOICE');

-- CreateTable
CREATE TABLE "crm_questions" (
    "id" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "label" TEXT NOT NULL,
    "help" TEXT NOT NULL DEFAULT '',
    "kind" "CrmQuestionKind" NOT NULL DEFAULT 'YES_NO',
    "options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "required" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crm_questions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "crm_questions_planId_sort_idx" ON "crm_questions"("planId", "sort");

-- AddForeignKey
ALTER TABLE "crm_questions" ADD CONSTRAINT "crm_questions_planId_fkey" FOREIGN KEY ("planId") REFERENCES "crm_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

