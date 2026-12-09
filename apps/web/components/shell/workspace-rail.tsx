"use client";

import { useQuery } from "@tanstack/react-query";
import { CircleHelpIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { Tooltip } from "@/components/ui/tooltip";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { cn, initials } from "@/lib/utils";
import type { ShellWorkspace } from "./types";
import { useT } from "@/lib/i18n/client";

export function WorkspaceRail({
  workspaces,
  currentSlug,
  canCreate,
}: {
  workspaces: ShellWorkspace[];
  currentSlug: string;
  canCreate: boolean;
}) {
  const t = useT();
  const { data: unread = {} } = useQuery({
    queryKey: keys.unreadTotals(),
    queryFn: () => api<Record<string, number>>("/api/me/unread"),
    staleTime: 10_000,
  });
  return (
    <nav
      aria-label={t("Workspaces")}
      className="flex w-16 shrink-0 flex-col items-center gap-2 bg-rail py-3 text-rail-foreground"
    >
      <ul className="flex flex-col items-center gap-2">
        {workspaces.map((ws) => {
          const active = ws.slug === currentSlug;
          const count = unread[ws.slug] ?? 0;
          return (
            <li key={ws.id} className="relative">
              {active ? (
                <span aria-hidden className="absolute top-1/2 -start-3 h-6 w-1 -translate-y-1/2 rounded-e bg-rail-foreground" />
              ) : null}
              <Tooltip label={count ? `${ws.name} · ${count} unread` : ws.name}>
                <Link
                  href={`/w/${ws.slug}`}
                  aria-current={active ? "page" : undefined}
                  aria-label={count ? `${ws.name}, ${count} unread` : ws.name}
                  className={cn(
                    "flex size-10 items-center justify-center rounded-xl bg-white/10 text-sm font-semibold transition hover:bg-white/20",
                    active && "bg-primary text-primary-foreground ring-2 ring-rail-foreground/60",
                  )}
                >
                  {initials(ws.name)}
                </Link>
              </Tooltip>
              {count && !active ? (
                <span
                  aria-hidden
                  className="absolute -top-1 -end-1 min-w-5 rounded-full bg-destructive px-1 text-center text-[11px] leading-5 font-semibold text-white ring-2 ring-rail"
                >
                  {count > 99 ? "99+" : count}
                </span>
              ) : null}
            </li>
          );
        })}
        {canCreate ? (
          <li>
            <Tooltip label={t("New workspace")}>
              <Link
                href="/new-workspace"
                aria-label={t("New workspace")}
                className="flex size-10 items-center justify-center rounded-xl border border-dashed border-white/30 hover:bg-white/10"
              >
                <PlusIcon className="size-4" />
              </Link>
            </Tooltip>
          </li>
        ) : null}
      </ul>
      <div className="mt-auto flex flex-col items-center gap-2">
        <Tooltip label={t("Help and shortcuts")}>
          <Link
            href={`/w/${currentSlug}/help`}
            aria-label={t("Help")}
            className="flex size-10 items-center justify-center rounded-xl hover:bg-white/10"
          >
            <CircleHelpIcon className="size-5" />
          </Link>
        </Tooltip>
      </div>
    </nav>
  );
}
