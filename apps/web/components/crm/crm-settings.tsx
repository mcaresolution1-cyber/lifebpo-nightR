"use client";

import type { CrmSettingsDTO } from "@teamhub/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { clockToMinutes, minutesToClock } from "@/components/ops/common";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Page, PageHeader } from "@/components/ui/page";
import { NativeSelect } from "@/components/ui/select";
import { keys } from "@/lib/chat/keys";
import { CarrierAdmin } from "./carrier-admin";
import { crmApi } from "./crm-api";

const ZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "Asia/Karachi",
  "UTC",
];

export function CrmSettingsPage({ slug, channels }: { slug: string; channels: { id: string; name: string }[] }) {
  const qc = useQueryClient();
  const s = useQuery({
    queryKey: keys.crm(slug, "settings"),
    queryFn: () => crmApi<CrmSettingsDTO>(`/api/w/${slug}/crm/settings`),
  });
  const save = useMutation({
    mutationFn: (body: Partial<CrmSettingsDTO>) =>
      crmApi<CrmSettingsDTO>(`/api/w/${slug}/crm/settings`, { method: "PATCH", body }),
    onSuccess: (d) => {
      qc.setQueryData(keys.crm(slug, "settings"), d);
      toast.success("Saved");
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const d = s.data;

  return (
    <Page>
      <PageHeader
        title="CRM settings"
        description="Business day, security timeouts, the CRM chat channel and the carrier list."
      />
      {d ? (
        <section className="grid gap-4 rounded-lg border p-4 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="tz">Business time zone</Label>
            <NativeSelect id="tz" value={d.timeZone} onChange={(e) => save.mutate({ timeZone: e.target.value })}>
              {[...new Set([d.timeZone, ...ZONES])].map((z) => (
                <option key={z}>{z}</option>
              ))}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">Lead IDs, follow-ups and the leaderboard use this time zone.</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="day-start">Business day starts at</Label>
            <Input
              id="day-start"
              type="time"
              defaultValue={minutesToClock(d.dayStartMinute)}
              onBlur={(e) => e.target.value && save.mutate({ dayStartMinute: clockToMinutes(e.target.value) })}
            />
            <p className="text-xs text-muted-foreground">
              For night shifts, e.g. 06:00 keeps a shift that runs past midnight on one day.
            </p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="idle">Lock the CRM after (minutes idle)</Label>
            <Input
              id="idle"
              type="number"
              min={5}
              max={240}
              defaultValue={d.idleMinutes}
              onBlur={(e) => save.mutate({ idleMinutes: Number(e.target.value) })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ttl">Access codes expire after (hours)</Label>
            <Input
              id="ttl"
              type="number"
              min={1}
              max={168}
              defaultValue={d.codeTtlHours}
              onBlur={(e) => save.mutate({ codeTtlHours: Number(e.target.value) })}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="channel">CRM channel</Label>
            <NativeSelect
              id="channel"
              value={d.channelId ?? ""}
              onChange={(e) => save.mutate({ channelId: e.target.value || null })}
            >
              <option value="">No channel</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  🔒 {c.name}
                </option>
              ))}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">
              A private channel that gets cards for new submissions and closed deals (Lead ID, closer, carrier and premium only).
            </p>
          </div>
          <label className="flex items-center gap-2 self-center text-sm">
            <input type="checkbox" checked={d.celebrate} onChange={(e) => save.mutate({ celebrate: e.target.checked })} />
            Celebrate closed deals in the CRM channel 🎉
          </label>
        </section>
      ) : null}

      <CarrierAdmin slug={slug} />
    </Page>
  );
}
