import {
  getConversationSummary,
  setChannelArchived,
  setConversationAppearance,
  setConversationPinned,
  updateChannel,
} from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

type P = { slug: string; id: string };

export const GET = workspaceRoute<P>(async ({ actor, params }) => getConversationSummary(actor, params.id));

/**
 * Body may contain: name, purpose (channel admins), archived (channel admins), pinned (personal),
 * icon and color (channel admins; any member of a group chat).
 */
export const PATCH = workspaceRoute<P>(async ({ actor, params, body }) => {
  const input = asObject(body);
  if (typeof input.pinned === "boolean") await setConversationPinned(actor, params.id, input.pinned);
  if ("name" in input || "purpose" in input) {
    await updateChannel(actor, params.id, {
      ...(typeof input.name === "string" ? { name: input.name } : {}),
      ...(typeof input.purpose === "string" ? { purpose: input.purpose } : {}),
    });
  }
  if ("icon" in input || "color" in input) {
    await setConversationAppearance(actor, params.id, {
      ...("icon" in input ? { icon: input.icon } : {}),
      ...("color" in input ? { color: input.color } : {}),
    });
  }
  if (typeof input.archived === "boolean") await setChannelArchived(actor, params.id, input.archived);
  return getConversationSummary(actor, params.id);
});
