"use client";

import type { SessionDTO } from "@teamhub/core";
import { LaptopIcon, SmartphoneIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/chat/api-client";
import { useT } from "@/lib/i18n/client";

/** Where I am signed in, with sign-out for each device or all others. */
export function SessionsSettings({ slug, initial }: { slug: string; initial: SessionDTO[] }) {
  const t = useT();
  const [sessions, setSessions] = useState(initial);
  const [busy, setBusy] = useState(false);

  async function revoke(body: { sessionId: string } | { others: true }) {
    setBusy(true);
    try {
      await api(`/api/w/${slug}/me/sessions`, { method: "DELETE", body });
      setSessions((await api<{ sessions: SessionDTO[] }>(`/api/w/${slug}/me/sessions`)).sessions);
      toast.success(t("Signed out"));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const others = sessions.filter((s) => !s.current).length;
  return (
    <div className="grid gap-3">
      <ul className="grid gap-2" data-testid="sessions">
        {sessions.map((s) => {
          const Icon = /Android|iOS/.test(s.device) ? SmartphoneIcon : LaptopIcon;
          return (
            <li key={s.id} className="flex items-center gap-3 rounded-md border p-3">
              <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {s.device}
                  {s.current ? <Badge>{t("This device")}</Badge> : null}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("Last active {when}", { when: new Date(s.lastActiveAt).toLocaleString() })}
                  {s.ip ? ` · ${s.ip}` : ""}
                </p>
              </div>
              {s.current ? null : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void revoke({ sessionId: s.id })}>
                  {t("Sign out")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {others > 0 ? (
        <Button variant="outline" className="justify-self-start" disabled={busy} onClick={() => void revoke({ others: true })}>
          {t("Sign out all other devices")}
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">{t("You're not signed in anywhere else.")}</p>
      )}
    </div>
  );
}
