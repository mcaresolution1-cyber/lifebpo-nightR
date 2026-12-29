-- Deleting a workspace removes its audit log with it. The log stays append-only otherwise: a row may be deleted only
-- when its workspace no longer exists (the cascade from that delete), the same rule other append-only tables use.
-- Global entries (no workspace), including the record of the deletion itself, can never be deleted.
ALTER TABLE "audit_logs" DROP CONSTRAINT "audit_logs_workspaceId_fkey";
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD."workspaceId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "workspaces" WHERE "id" = OLD."workspaceId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
