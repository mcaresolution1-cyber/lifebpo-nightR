"use client";

import type { CarrierDTO, CrmSettingsDTO } from "@teamhub/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { clockToMinutes, minutesToClock } from "@/components/ops/common";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Page, PageHeader } from "@/components/ui/page";
import { NativeSelect } from "@/components/ui/select";
import { keys } from "@/lib/chat/keys";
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
  const carriers = useQuery({
    queryKey: keys.crm(slug, "carriers", "all"),
    queryFn: () => crmApi<CarrierDTO[]>(`/api/w/${slug}/crm/carriers?all=1`),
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
  const refreshCarriers = () => qc.invalidateQueries({ queryKey: keys.crm(slug, "carriers") });
  const call = async (path: string, method: string, body: unknown) => {
    try {
      await crmApi(`/api/w/${slug}/crm/${path}`, { method, body });
      void refreshCarriers();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save.");
    }
  };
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

      <section className="grid gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Carriers</h2>
          <AddInline label="Add carrier" onAdd={(name) => call("carriers", "POST", { name })} />
        </div>
        <p className="text-sm text-muted-foreground">
          Each product appears in the closer&apos;s Primary carrier and Backup carrier lists, in this order, under the label
          shown. Switch a product off to hide it from both lists; leads already saved keep their carriers.
        </p>
        {carriers.data?.map((c) => (
          <div key={c.id} className="rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium">{c.name}</span>
              <label className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={c.active}
                  onChange={(e) => call(`carriers/${c.id}`, "PATCH", { name: c.name, active: e.target.checked })}
                />
                Active
              </label>
              <span className="ms-auto">
                <AddInline
                  label="Add product"
                  withType
                  onAdd={(name, planType) => call("plans", "POST", { carrierId: c.id, name, planType })}
                />
              </span>
            </div>
            <ul className="mt-2 grid gap-1 text-sm">
              {c.plans.map((p) => (
                <li key={p.id} className="flex items-center gap-3 rounded px-2 py-1 hover:bg-muted/50">
                  <span className={p.active ? "" : "text-muted-foreground line-through"}>{p.label}</span>
                  {p.planType ? <span className="text-xs text-muted-foreground">{p.planType}</span> : null}
                  <label className="ms-auto flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={p.active}
                      onChange={(e) => call(`plans/${p.id}`, "PATCH", { name: p.name, active: e.target.checked })}
                    />
                    Active
                  </label>
                </li>
              ))}
              {!c.plans.length ? <li className="text-xs text-muted-foreground">No products yet.</li> : null}
            </ul>
          </div>
        ))}
      </section>
    </Page>
  );
}

function AddInline({
  label,
  withType,
  onAdd,
}: {
  label: string;
  withType?: boolean;
  onAdd: (name: string, planType: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState("");
  if (!open)
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <PlusIcon /> {label}
      </Button>
    );
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        await onAdd(name.trim(), type);
        setName("");
        setType("");
        setOpen(false);
      }}
    >
      <Input
        aria-label="Name"
        autoFocus
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="h-8 w-44"
      />
      {withType ? (
        <Input
          aria-label="Plan type"
          placeholder="Plan type"
          value={type}
          onChange={(e) => setType(e.target.value)}
          className="h-8 w-32"
        />
      ) : null}
      <Button size="sm" type="submit">
        Add
      </Button>
      <Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </form>
  );
}
