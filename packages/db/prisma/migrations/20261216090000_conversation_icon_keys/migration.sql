-- Channel icons are now named business icons, not emoji: clear emoji chosen before this change.
UPDATE "conversations" SET "icon" = NULL WHERE "icon" IS NOT NULL;
