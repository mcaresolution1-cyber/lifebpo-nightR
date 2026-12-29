"use client";

import type { NotificationPrefsDTO } from "@teamhub/core/realtime-types";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellIcon,
  BellOffIcon,
  KeyboardIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  SettingsIcon,
  ShieldIcon,
  SmileIcon,
  SunIcon,
  WifiIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { useState } from "react";
import { toast } from "sonner";
import { SetStatusDialog, StatusBadge } from "@/components/chat/custom-status";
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
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useChat } from "@/lib/chat/realtime-provider";
import { usePresence } from "@/lib/chat/stores";
import { useT } from "@/lib/i18n/client";
import { useStatusOf } from "@/lib/notify/status";
import { useShortcutsHelp } from "./shortcuts";
import type { ShellUser } from "./types";
import { ROLE_LABEL } from "@teamhub/core/permissions";
import { SuperAdminCrown } from "@/components/ui/status";

/** Paused notifications: a time in the future, or null. */
export function pausedUntil(p: NotificationPrefsDTO | undefined, now = Date.now()): Date | null {
  if (!p?.dndUntil) return null;
  const d = new Date(p.dndUntil);
  return d.getTime() > now ? d : null;
}

function tomorrowMorning(): Date {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(8, 0, 0, 0);
  return d;
}

export function UserMenu({
  user,
  slug,
  roleLabel,
  adminHref,
}: {
  user: ShellUser;
  slug: string;
  roleLabel: string;
  adminHref: string | null;
}) {
  const router = useRouter();
  const t = useT();
  const qc = useQueryClient();
  const { theme, setTheme } = useTheme();
  const { socket } = useChat();
  const mine = usePresence((s) => s.mine);
  const myStatus = useStatusOf(user.id);
  const [statusOpen, setStatusOpen] = useState(false);
  const { data: prefs } = useQuery({
    queryKey: keys.prefs(slug),
    queryFn: () => api<NotificationPrefsDTO>(`/api/w/${slug}/me/prefs`),
    staleTime: Infinity,
  });
  const paused = pausedUntil(prefs);

  const setPresence = (value: string) => {
    const next = value as "auto" | "away" | "busy";
    usePresence.getState().setMine(next);
    socket?.emit("presence:set", { state: next === "auto" ? "online" : next });
  };

  const pause = async (until: Date | null) => {
    try {
      const next = await api<NotificationPrefsDTO>(`/api/w/${slug}/me/prefs`, {
        method: "PATCH",
        body: { dndUntil: until ? until.toISOString() : null },
      });
      qc.setQueryData(keys.prefs(slug), next);
      toast.success(
        until
          ? t("Notifications paused until {time}", {
              time: until.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }),
            })
          : t("Notifications resumed"),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("Could not update."));
    }
  };
  const inHours = (h: number) => new Date(Date.now() + h * 3_600_000);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger className="flex w-full items-center gap-2 rounded-md p-1.5 text-start hover:bg-accent focus-visible:outline-2">
          <span className="relative">
            <UserAvatar name={user.name} image={user.image} />
            <PresenceDot userId={user.id} overlay />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1 text-sm font-medium">
              <span className="truncate">{user.name}</span>
              <StatusBadge userId={user.id} />
              {paused ? (
                <BellOffIcon className="size-3 shrink-0 text-muted-foreground" aria-label={t("Notifications paused")} />
              ) : null}
            </span>
            {roleLabel === ROLE_LABEL.OWNER ? (
              <SuperAdminCrown label={t(roleLabel)} size="size-3.5" className="mt-0.5" />
            ) : (
              <span className="block truncate text-xs text-muted-foreground">{t(roleLabel)}</span>
            )}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel className="truncate">{user.email}</DropdownMenuLabel>
          <DropdownMenuItem onSelect={() => setStatusOpen(true)}>
            <SmileIcon />
            <span className="truncate">
              {myStatus ? `${myStatus.emoji ?? ""} ${myStatus.text ?? ""}`.trim() : t("Set a status")}
            </span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t("Availability")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={mine} onValueChange={setPresence}>
            <DropdownMenuRadioItem value="auto">{t("Automatic (online / away when idle)")}</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="away">{t("Away")}</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="busy">{t("Busy")}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          {paused ? (
            <>
              <DropdownMenuLabel className="font-normal text-muted-foreground">
                {t("Paused until {time}", {
                  time: paused.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" }),
                })}
              </DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => void pause(null)}>
                <BellIcon /> {t("Resume notifications")}
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <DropdownMenuLabel>{t("Pause notifications")}</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => void pause(inHours(0.5))}>
                <BellOffIcon /> {t("For 30 minutes")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void pause(inHours(1))}>
                <BellOffIcon /> {t("For 1 hour")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void pause(inHours(2))}>
                <BellOffIcon /> {t("For 2 hours")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void pause(tomorrowMorning())}>
                <BellOffIcon /> {t("Until tomorrow morning")}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href={`/w/${slug}/settings`}>
              <SettingsIcon /> {t("Profile and preferences")}
            </Link>
          </DropdownMenuItem>
          {adminHref ? (
            <DropdownMenuItem asChild>
              <Link href={adminHref}>
                <ShieldIcon /> {t("Admin console")}
              </Link>
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => useShortcutsHelp.getState().setOpen(true)}>
            <KeyboardIcon /> {t("Keyboard shortcuts")}
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href={`/w/${slug}/connection`}>
              <WifiIcon /> {t("Connection check")}
            </Link>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t("Theme")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
            <DropdownMenuRadioItem value="light">
              <SunIcon /> {t("Light")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark">
              <MoonIcon /> {t("Dark")}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">
              <MonitorIcon /> {t("System")}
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
            <LogOutIcon /> {t("Sign out")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {statusOpen ? <SetStatusDialog open onOpenChange={setStatusOpen} /> : null}
    </>
  );
}
