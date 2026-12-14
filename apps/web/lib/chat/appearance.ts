import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";

export type ConversationColor = NonNullable<ConversationSummaryDTO["color"]>;

/** Readable in both themes: a 600-ish shade on light backgrounds, a 400-ish shade on dark ones. */
export const COLOR_STYLE: Record<ConversationColor, { label: string; text: string; tile: string; swatch: string }> = {
  teal: {
    label: "Teal",
    text: "text-teal-700 dark:text-teal-300",
    tile: "bg-teal-500/15 text-teal-700 dark:text-teal-300",
    swatch: "bg-teal-500",
  },
  blue: {
    label: "Blue",
    text: "text-blue-700 dark:text-blue-300",
    tile: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
    swatch: "bg-blue-500",
  },
  indigo: {
    label: "Indigo",
    text: "text-indigo-700 dark:text-indigo-300",
    tile: "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300",
    swatch: "bg-indigo-500",
  },
  violet: {
    label: "Violet",
    text: "text-violet-700 dark:text-violet-300",
    tile: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
    swatch: "bg-violet-500",
  },
  pink: {
    label: "Pink",
    text: "text-pink-700 dark:text-pink-300",
    tile: "bg-pink-500/15 text-pink-700 dark:text-pink-300",
    swatch: "bg-pink-500",
  },
  red: {
    label: "Red",
    text: "text-red-700 dark:text-red-300",
    tile: "bg-red-500/15 text-red-700 dark:text-red-300",
    swatch: "bg-red-500",
  },
  orange: {
    label: "Orange",
    text: "text-orange-700 dark:text-orange-300",
    tile: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
    swatch: "bg-orange-500",
  },
  amber: {
    label: "Amber",
    text: "text-amber-700 dark:text-amber-300",
    tile: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    swatch: "bg-amber-500",
  },
  green: {
    label: "Green",
    text: "text-green-700 dark:text-green-300",
    tile: "bg-green-500/15 text-green-700 dark:text-green-300",
    swatch: "bg-green-500",
  },
};

export const COLORS = Object.keys(COLOR_STYLE) as ConversationColor[];

/** The colour of a channel or group: the one chosen, or a stable one picked from its id. DMs have none. */
export function conversationColor(c: Pick<ConversationSummaryDTO, "id" | "kind" | "color">): ConversationColor | null {
  if (c.kind !== "CHANNEL" && c.kind !== "GROUP") return null;
  if (c.color) return c.color;
  let h = 0;
  for (const ch of c.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length]!;
}
