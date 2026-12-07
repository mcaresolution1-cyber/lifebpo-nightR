"use client";

import { CircleHelpIcon, PlusIcon } from "lucide-react";
import Link from "next/link";
import { Tooltip } from "@/components/ui/tooltip";
import { cn, initials } from "@/lib/utils";
import type { ShellWorkspace } from "./types";

export function WorkspaceRail({
  workspaces,
  currentSlug,
  canCreate,
}: {
  workspaces: ShellWorkspace[];
  currentSlug: string;
  canCreate: boolean;
}) {
  return (
    <nav aria-label="Workspaces" className="flex w-16 shrink-0 flex-col items-center gap-2 bg-rail py-3 text-rail-foreground">
      <ul className="flex flex-col items-center gap-2">
        {workspaces.map((ws) => {
          const active = ws.slug === currentSlug;
          return (
            <li key={ws.id} className="relative">
              {active ? (
                <span aria-hidden className="absolute top-1/2 -left-3 h-6 w-1 -translate-y-1/2 rounded-r bg-rail-foreground" />
              ) : null}
              <Tooltip label={ws.name}>
                <Link
                  href={`/w/${ws.slug}`}
                  aria-current={active ? "page" : undefined}
                  aria-label={ws.name}
                  className={cn(
                    "flex size-10 items-center justify-center rounded-xl bg-white/10 text-sm font-semibold transition hover:bg-white/20",
                    active && "bg-primary text-primary-foreground ring-2 ring-rail-foreground/60",
                  )}
                >
                  {initials(ws.name)}
                </Link>
              </Tooltip>
            </li>
          );
        })}
        {canCreate ? (
          <li>
            <Tooltip label="New workspace">
              <Link
                href="/new-workspace"
                aria-label="New workspace"
                className="flex size-10 items-center justify-center rounded-xl border border-dashed border-white/30 hover:bg-white/10"
              >
                <PlusIcon className="size-4" />
              </Link>
            </Tooltip>
          </li>
        ) : null}
      </ul>
      <div className="mt-auto flex flex-col items-center gap-2">
        <Tooltip label="Help and shortcuts">
          <Link
            href={`/w/${currentSlug}/help`}
            aria-label="Help"
            className="flex size-10 items-center justify-center rounded-xl hover:bg-white/10"
          >
            <CircleHelpIcon className="size-5" />
          </Link>
        </Tooltip>
      </div>
    </nav>
  );
}
