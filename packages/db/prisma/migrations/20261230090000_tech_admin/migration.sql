-- One platform-wide mail server, set by the Tech Administration.
CREATE TABLE "platform_mail_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 587,
    "security" TEXT NOT NULL DEFAULT 'starttls',
    "username" TEXT NOT NULL DEFAULT '',
    "passwordEnc" TEXT,
    "fromName" TEXT NOT NULL,
    "fromEmail" TEXT NOT NULL,
    "replyTo" TEXT NOT NULL DEFAULT '',
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "platform_mail_settings_pkey" PRIMARY KEY ("id")
);

-- Carry over the mail server a workspace already set up (the most recently saved one that is switched on), so email
-- keeps working after the move.
INSERT INTO "platform_mail_settings" ("id", "enabled", "host", "port", "security", "username", "passwordEnc", "fromName", "fromEmail", "replyTo", "updatedById", "updatedAt")
SELECT 'default', "enabled", "host", "port", "security", "username", "passwordEnc", "fromName", "fromEmail", "replyTo", "updatedById", "updatedAt"
FROM "mail_settings"
WHERE "enabled" = true AND "host" <> ''
ORDER BY "updatedAt" DESC
LIMIT 1;

-- The Tech Administration account (one per server; set by `pnpm bootstrap:tech-admin`).
ALTER TABLE "users" ADD COLUMN "isTechAdmin" BOOLEAN NOT NULL DEFAULT false;
