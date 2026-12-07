"use client";

import type { ConversationSummaryDTO } from "@teamhub/core/realtime-types";
import { HashIcon, LockIcon, MegaphoneIcon, UsersIcon } from "lucide-react";
import { UserAvatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import { PresenceDot } from "./presence-dot";

export function ConversationAvatar({ c, myName, className }: { c: ConversationSummaryDTO; myName: string; className?: string }) {
  const box = cn(
    "relative flex size-7 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground",
    className,
  );
  if (c.kind === "DM" && c.participants[0]) {
    const p = c.participants[0];
    return (
      <span className="relative shrink-0">
        <UserAvatar name={p.name} image={p.image} className={cn("size-7", className)} />
        <PresenceDot userId={p.id} overlay />
      </span>
    );
  }
  if (c.kind === "SELF") return <UserAvatar name={myName} className={cn("size-7", className)} />;
  if (c.kind === "GROUP")
    return (
      <span className={box} aria-hidden>
        <UsersIcon className="size-4" />
      </span>
    );
  const Icon = c.isAnnouncement ? MegaphoneIcon : c.visibility === "PRIVATE" ? LockIcon : HashIcon;
  return (
    <span className={box} aria-hidden>
      <Icon className="size-4" />
    </span>
  );
}
