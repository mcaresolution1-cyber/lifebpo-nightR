"use client";

import type { getSecuritySettings } from "@teamhub/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/chat/api-client";

type Settings = Awaited<ReturnType<typeof getSecuritySettings>>;

export function SecuritySettings({ slug, initial, canRetention }: { slug: string; initial: Settings; canRetention: boolean }) {
  const router = useRouter();
  const [keep, setKeep] = useState(initial.retentionDays !== null);
  const [days, setDays] = useState(String(initial.retentionDays ?? 365));
  const [allow, setAllow] = useState(initial.ipAllowlist.join("\n"));
  const [busy, setBusy] = useState<string | null>(null);

  async function save(what: string, path: string, body: unknown, done: string) {
    setBusy(what);
    try {
      await api(`/api/w/${slug}/admin/security/${path}`, { method: "PUT", body });
      toast.success(done);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-6">
      {canRetention ? (
        <Card>
          <CardHeader>
            <CardTitle>Message retention</CardTitle>
            <CardDescription>
              Delete messages and their files after a period, every night. Threads with recent replies are kept until they go
              quiet. A channel can keep messages for a different period (set in its details panel). Deleted messages can&apos;t be
              recovered except from a backup.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void save("retention", "retention", { days: keep ? Number(days) : null }, "Retention saved.");
              }}
            >
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={keep}
                  onChange={(e) => setKeep(e.target.checked)}
                />
                Delete messages older than
              </label>
              <Input
                type="number"
                min={7}
                max={3650}
                aria-label="Days to keep messages"
                className="w-24"
                value={days}
                disabled={!keep}
                onChange={(e) => setDays(e.target.value)}
              />
              <span className="text-sm">days</span>
              <Button type="submit" disabled={busy === "retention"}>
                Save
              </Button>
            </form>
            <p className="mt-2 text-xs text-muted-foreground">
              Now:{" "}
              {initial.retentionDays === null
                ? "messages are kept forever."
                : `messages are kept for ${initial.retentionDays} days.`}
            </p>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Approved networks</CardTitle>
          <CardDescription>
            Only people connecting from these addresses can use the workspace (for example your office&apos;s public IP or VPN
            range). Leave empty to allow any network. A Super Admin can always get in, so a wrong list can be fixed.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2">
          <Label htmlFor="allowlist">One IP address or range per line</Label>
          <textarea
            id="allowlist"
            className="min-h-28 rounded-md border bg-transparent px-3 py-2 font-mono text-sm"
            placeholder={"203.0.113.10\n198.51.100.0/24"}
            value={allow}
            onChange={(e) => setAllow(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">Your current address: {initial.currentIp ?? "unknown"}</p>
          <div className="flex gap-2">
            <Button
              disabled={busy === "ip"}
              onClick={() =>
                void save(
                  "ip",
                  "ip-allowlist",
                  { entries: allow.split(/[\s,]+/).filter(Boolean) },
                  allow.trim() ? "Approved networks saved." : "Any network is allowed now.",
                )
              }
            >
              Save networks
            </Button>
            {initial.currentIp ? (
              <Button
                variant="outline"
                onClick={() => setAllow((a) => (a.trim() ? `${a.trim()}\n${initial.currentIp}` : initial.currentIp!))}
              >
                Add my address
              </Button>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Channels with restrictions</CardTitle>
          <CardDescription>
            Channel admins can turn off file downloads and forwarding in a channel&apos;s details panel. Those channels are listed
            here.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {initial.channels.length === 0 ? (
            <p className="text-sm text-muted-foreground">No channel has restrictions.</p>
          ) : (
            <ul className="grid gap-1 text-sm">
              {initial.channels.map((c) => (
                <li key={c.id} className="flex flex-wrap gap-2">
                  <Link className="font-medium hover:underline" href={`/w/${slug}/c/${c.id}`}>
                    #{c.name}
                  </Link>
                  <span className="text-muted-foreground">
                    {[
                      c.restrictDownload && "no downloads",
                      c.restrictForward && "no forwarding",
                      c.retentionDays && `kept ${c.retentionDays} days`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
