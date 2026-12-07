"use client";

import { LogOutIcon, MonitorIcon, MoonIcon, SettingsIcon, ShieldIcon, SunIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { PresenceDot } from "@/components/chat/presence-dot";
import { UserAvatar } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { authClient } from "@/lib/auth-client";
import { useChat } from "@/lib/chat/realtime-provider";
import { usePresence } from "@/lib/chat/stores";
import type { ShellUser } from "./types";

export function UserMenu({
  user,
  slug,
  roleLabel,
  showAdmin,
}: {
  user: ShellUser;
  slug: string;
  roleLabel: string;
  showAdmin: boolean;
}) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const { socket } = useChat();
  const mine = usePresence((s) => s.mine);
  const setStatus = (value: string) => {
    const next = value as "auto" | "away" | "busy";
    usePresence.getState().setMine(next);
    socket?.emit("presence:set", { state: next === "auto" ? "online" : next });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex w-full items-center gap-2 rounded-md p-1.5 text-left hover:bg-accent focus-visible:outline-2">
        <span className="relative">
          <UserAvatar name={user.name} image={user.image} />
          <PresenceDot userId={user.id} overlay />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{user.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{roleLabel}</span>
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel className="truncate">{user.email}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Status</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={mine} onValueChange={setStatus}>
          <DropdownMenuRadioItem value="auto">Automatic (online / away when idle)</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="away">Away</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="busy">Busy</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href={`/w/${slug}/settings`}>
            <SettingsIcon /> Profile and preferences
          </Link>
        </DropdownMenuItem>
        {showAdmin ? (
          <DropdownMenuItem asChild>
            <Link href={`/w/${slug}/admin/members`}>
              <ShieldIcon /> Members and invites
            </Link>
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
          <DropdownMenuRadioItem value="light">
            <SunIcon /> Light
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <MoonIcon /> Dark
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <MonitorIcon /> System
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={async () => {
            await authClient.signOut();
            router.replace("/login");
            router.refresh();
          }}
        >
          <LogOutIcon /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
