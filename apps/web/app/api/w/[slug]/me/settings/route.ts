import { updateUserSettings } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

/** Body may contain: locale ("en" | "ur"), timezone (IANA name). */
export const PATCH = workspaceRoute<{ slug: string }>(async ({ actor, body }) => {
  const input = asObject(body);
  await updateUserSettings(actor.userId, {
    ...(typeof input.locale === "string" ? { locale: input.locale } : {}),
    ...(typeof input.timezone === "string" ? { timezone: input.timezone } : {}),
  });
  return { ok: true };
});
