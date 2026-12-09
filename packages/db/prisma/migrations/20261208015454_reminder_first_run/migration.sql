/*
  Warnings:

  - Added the required column `firstRunAt` to the `reminders` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "reminders" ADD COLUMN     "firstRunAt" TIMESTAMP(3) NOT NULL;
