import { sendTestEmail } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Body: { to?: string } (defaults to me). Answers whether the mail server accepted it, and its error if not. */
export const POST = workspaceRoute(async ({ actor, body }) => sendTestEmail(actor, body));
