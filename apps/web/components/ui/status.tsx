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
  IdCardIcon,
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
import { cn } from "@/lib/utils";
import { StatusPill, type Tone } from "./status-pill";

/** The one place statuses get their colour and icon, so they read the same everywhere. */

export const ROLE_STYLE: Record<Role, { tone: Tone; icon: LucideIcon }> = {
  OWNER: { tone: "warning", icon: CrownIcon },
  ADMIN: { tone: "highlight", icon: ShieldCheckIcon },
  HR: { tone: "success", icon: IdCardIcon },
  HOD: { tone: "info", icon: Building2Icon },
  MANAGER: { tone: "primary", icon: UsersRoundIcon },
  TEAM_LEAD: { tone: "primary", icon: UserCogIcon },
  AGENT: { tone: "neutral", icon: UserIcon },
  GUEST: { tone: "neutral", icon: UserRoundIcon },
};

/**
 * Super Admins (the OWNER role) are never labelled in words beside their name: they get a gold crown only. The role
 * name stays available to screen readers and as a tooltip.
 */
export function SuperAdminCrown({
  label,
  className,
  size = "size-4",
  testId,
}: {
  label: React.ReactNode;
  className?: string;
  size?: string;
  testId?: string;
}) {
  const text = typeof label === "string" ? label : "Super Admin";
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      data-testid={testId}
      data-role="OWNER"
      className={cn("inline-flex shrink-0 items-center text-amber-500 dark:text-amber-400", className)}
    >
      <CrownIcon className={cn(size, "fill-current")} strokeWidth={2} aria-hidden />
    </span>
  );
}

export function RolePill({ role, children, ...props }: { role: Role; children: React.ReactNode } & React.ComponentProps<"span">) {
  if (role === "OWNER") return <SuperAdminCrown label={children} className={props.className} />;
  const s = ROLE_STYLE[role];
  return (
    <StatusPill tone={s.tone} icon={s.icon} {...props}>
      {children}
    </StatusPill>
  );
}

/** Solid fills for the small role mark on avatars: strong enough to read at 14px on any background. */
const SOLID: Record<Tone, string> = {
  primary: "bg-primary text-primary-foreground",
  success: "bg-success text-white dark:text-background",
  warning: "bg-warning text-white dark:text-background",
  danger: "bg-danger text-white dark:text-background",
  info: "bg-info text-white dark:text-background",
  highlight: "bg-highlight text-white dark:text-background",
  neutral: "bg-muted-foreground text-background",
};

/** A role's icon in a small solid circle, pinned to the corner of an avatar. */
export function RoleMark({ role, label, className }: { role: Role; label: string; className?: string }) {
  const s = ROLE_STYLE[role];
  const Icon = s.icon;
  return (
    <span
      className={cn(
        "pointer-events-none absolute -end-1 -bottom-1 grid size-4 place-items-center rounded-full ring-2 ring-background",
        SOLID[s.tone],
        className,
      )}
      title={label}
      data-testid="role-mark"
      data-role={role}
    >
      <Icon className="size-2.5" strokeWidth={2.75} aria-hidden />
    </span>
  );
}

/** The compact role tag shown beside a name in chat: same icon and colour as everywhere else. */
export function RoleTag({ role, children, className }: { role: Role; children: React.ReactNode; className?: string }) {
  if (role === "OWNER") return <SuperAdminCrown label={children} className={className} size="size-3.5" testId="role-tag" />;
  const s = ROLE_STYLE[role];
  return (
    <StatusPill
      tone={s.tone}
      icon={s.icon}
      className={cn("h-5 gap-1 ps-1.5 pe-2 text-[10px] [&>svg]:size-3", className)}
      data-testid="role-tag"
      data-role={role}
    >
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
