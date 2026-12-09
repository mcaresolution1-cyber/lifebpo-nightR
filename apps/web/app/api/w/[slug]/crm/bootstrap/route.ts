import { bootstrapCrmSuperAdmin } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** The workspace Owner becomes the CRM's first Super Admin (only while it has none). Returns their access code. */
export const POST = workspaceRoute(async ({ actor }) => bootstrapCrmSuperAdmin(actor));
