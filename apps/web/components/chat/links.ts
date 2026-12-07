import type { MessageDTO } from "@teamhub/core/realtime-types";

/** Deep link to a message. Thread replies open their thread too. */
export function messageHref(slug: string, m: Pick<MessageDTO, "id" | "conversationId" | "parentId">): string {
  const base = `/w/${slug}/c/${m.conversationId}?msg=${m.id}`;
  return m.parentId ? `${base}&thread=${m.parentId}` : base;
}
