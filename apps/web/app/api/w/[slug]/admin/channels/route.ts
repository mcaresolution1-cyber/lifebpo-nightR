import { adminListChannels, assertCan, createChannel } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";

/** Every channel and private group (never their messages), for people who manage them all. */
export const GET = workspaceRoute(async ({ actor }) => adminListChannels(actor));

/** Body: { name, purpose, visibility, category, memberIds, adminIds, joinAsAdmin } */
export const POST = workspaceRoute(async ({ actor, body }) => {
  assertCan(actor, "channel.manage.any");
  const created = await createChannel(actor, body as Parameters<typeof createChannel>[1]);
  return { id: created.id };
});
