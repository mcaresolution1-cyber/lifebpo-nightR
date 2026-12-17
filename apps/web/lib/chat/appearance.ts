import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import {
  AwardIcon,
  BriefcaseIcon,
  Building2Icon,
  CalendarDaysIcon,
  ChartColumnIcon,
  CircleDollarSignIcon,
  ClipboardListIcon,
  ClockIcon,
  FileTextIcon,
  GlobeIcon,
  GraduationCapIcon,
  HandshakeIcon,
  HeadsetIcon,
  HeartPulseIcon,
  LaptopIcon,
  type LucideIcon,
  MailIcon,
  MegaphoneIcon,
  PhoneIcon,
  ReceiptIcon,
  RocketIcon,
  ScaleIcon,
  ShieldCheckIcon,
  StarIcon,
  TargetIcon,
  TrendingUpIcon,
  UsersIcon,
  WalletIcon,
  WrenchIcon,
} from "lucide-react";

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

/** The business icons a channel or group can use, in picker order. Keys match CONVERSATION_ICONS on the server. */
export const ICON_STYLE: Record<string, { label: string; icon: LucideIcon }> = {
  briefcase: { label: "Briefcase", icon: BriefcaseIcon },
  building: { label: "Office", icon: Building2Icon },
  headset: { label: "Headset", icon: HeadsetIcon },
  phone: { label: "Phone", icon: PhoneIcon },
  megaphone: { label: "Announcements", icon: MegaphoneIcon },
  users: { label: "Team", icon: UsersIcon },
  handshake: { label: "Deals", icon: HandshakeIcon },
  target: { label: "Targets", icon: TargetIcon },
  chart: { label: "Reports", icon: ChartColumnIcon },
  trending: { label: "Growth", icon: TrendingUpIcon },
  dollar: { label: "Finance", icon: CircleDollarSignIcon },
  wallet: { label: "Payroll", icon: WalletIcon },
  receipt: { label: "Billing", icon: ReceiptIcon },
  shield: { label: "Compliance", icon: ShieldCheckIcon },
  scale: { label: "Legal", icon: ScaleIcon },
  heart: { label: "Health", icon: HeartPulseIcon },
  clipboard: { label: "Tasks", icon: ClipboardListIcon },
  calendar: { label: "Schedule", icon: CalendarDaysIcon },
  clock: { label: "Shifts", icon: ClockIcon },
  file: { label: "Documents", icon: FileTextIcon },
  mail: { label: "Email", icon: MailIcon },
  laptop: { label: "IT", icon: LaptopIcon },
  wrench: { label: "Support", icon: WrenchIcon },
  graduation: { label: "Training", icon: GraduationCapIcon },
  award: { label: "Recognition", icon: AwardIcon },
  globe: { label: "Global", icon: GlobeIcon },
  rocket: { label: "Launch", icon: RocketIcon },
  star: { label: "Priority", icon: StarIcon },
};

export const ICONS = Object.keys(ICON_STYLE);
