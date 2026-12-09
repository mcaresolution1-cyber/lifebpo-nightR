import type { Role } from "@teamhub/db";
import {
  BadgeCheckIcon,
  BanIcon,
  Building2Icon,
  CalendarClockIcon,
  CircleCheckIcon,
  ClockIcon,
  CrownIcon,
  FilePenLineIcon,
  HandshakeIcon,
  type LucideIcon,
  PhoneCallIcon,
  PhoneIncomingIcon,
  PhoneOffIcon,
  ShieldCheckIcon,
  ThumbsDownIcon,
  UserCogIcon,
  UserIcon,
  UserRoundIcon,
  UsersRoundIcon,
} from "lucide-react";
import type * as React from "react";
import { StatusPill, type Tone } from "./status-pill";

/** The one place statuses get their colour and icon, so they read the same everywhere. */

export const ROLE_STYLE: Record<Role, { tone: Tone; icon: LucideIcon }> = {
  OWNER: { tone: "warning", icon: CrownIcon },
  ADMIN: { tone: "highlight", icon: ShieldCheckIcon },
  HOD: { tone: "info", icon: Building2Icon },
  MANAGER: { tone: "primary", icon: UsersRoundIcon },
  TEAM_LEAD: { tone: "primary", icon: UserCogIcon },
  AGENT: { tone: "neutral", icon: UserIcon },
  GUEST: { tone: "neutral", icon: UserRoundIcon },
};

export function RolePill({ role, children, ...props }: { role: Role; children: React.ReactNode } & React.ComponentProps<"span">) {
  const s = ROLE_STYLE[role];
  return (
    <StatusPill tone={s.tone} icon={s.icon} {...props}>
      {children}
    </StatusPill>
  );
}

export function MemberStatePill({ active }: { active: boolean }) {
  return active ? (
    <StatusPill tone="success" icon={CircleCheckIcon}>
      Active
    </StatusPill>
  ) : (
    <StatusPill tone="neutral" icon={BanIcon}>
      Deactivated
    </StatusPill>
  );
}

export type LeadStatusKey =
  | "DRAFT"
  | "AWAITING_REVIEW"
  | "VERIFIED"
  | "CALL_AGAIN"
  | "CALLBACK"
  | "SCHEDULED_CALL"
  | "UNABLE_TO_CONTACT"
  | "NOT_INTERESTED"
  | "DEAL_CLOSED";

export const LEAD_STATUS_STYLE: Record<LeadStatusKey, { tone: Tone; icon: LucideIcon }> = {
  DRAFT: { tone: "neutral", icon: FilePenLineIcon },
  AWAITING_REVIEW: { tone: "warning", icon: ClockIcon },
  VERIFIED: { tone: "info", icon: BadgeCheckIcon },
  CALL_AGAIN: { tone: "highlight", icon: PhoneCallIcon },
  CALLBACK: { tone: "highlight", icon: PhoneIncomingIcon },
  SCHEDULED_CALL: { tone: "highlight", icon: CalendarClockIcon },
  UNABLE_TO_CONTACT: { tone: "danger", icon: PhoneOffIcon },
  NOT_INTERESTED: { tone: "danger", icon: ThumbsDownIcon },
  DEAL_CLOSED: { tone: "success", icon: HandshakeIcon },
};
