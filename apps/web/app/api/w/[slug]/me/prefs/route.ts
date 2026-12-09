import { getNotificationPrefs, updateNotificationPrefs } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

type P = { slug: string };

export const GET = workspaceRoute<P>(async ({ actor }) => getNotificationPrefs(actor.userId));

/** Partial update: any of desktop, sound, dndEnabled, dndStart, dndEnd, dndDays, dndUntil, emailDigest, watchUserIds. */
export const PATCH = workspaceRoute<P>(async ({ actor, body }) => updateNotificationPrefs(actor, body));
