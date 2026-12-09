"use client";

import { EmptyState } from "@/components/ui/empty-state";
import type { BotDTO } from "@teamhub/core";
import { BotIcon, CopyIcon, KeyRoundIcon, PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";

interface Channel {
  id: string;
  name: string;
  private: boolean;
}

/** A secret shown once, with a copy button. */
function Secret({ label, value, onDone }: { label: string; value: string; onDone: () => void }) {
  return (
    <div role="alert" className="grid gap-2 rounded-md border border-amber-500/50 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
      <p className="font-medium">{label}</p>
      <p className="text-muted-foreground">Copy it now. It will not be shown again; if it is lost, make a new one.</p>
      <div className="flex gap-2">
        <Input readOnly value={value} aria-label={label} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Copy"
          onClick={() => void navigator.clipboard.writeText(value).then(() => toast.success("Copied."))}
        >
          <CopyIcon />
        </Button>
      </div>
      <div>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          I have copied it
        </Button>
      </div>
    </div>
  );
}

export function IntegrationsAdmin({
  slug,
  appUrl,
  bots,
  channels,
  assistant,
}: {
  slug: string;
  appUrl: string;
  bots: BotDTO[];
  channels: Channel[];
  assistant: { configured: boolean; enabled: boolean };
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [secret, setSecret] = useState<{ label: string; value: string } | null>(null);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const r = await api<{ bot: BotDTO; token: string }>(`/api/w/${slug}/admin/bots`, { method: "POST", body: { name } });
      setName("");
      setSecret({ label: `API token for ${r.bot.name}`, value: r.token });
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };
  return (
    <div className="grid gap-4">
      <AssistantCard slug={slug} initial={assistant} />
      {secret ? <Secret {...secret} onDone={() => setSecret(null)} /> : null}
      <form onSubmit={create} className="flex flex-wrap items-end gap-2" aria-label="Add a bot">
        <div className="grid gap-1">
          <Label htmlFor="bot-name">New bot</Label>
          <Input
            id="bot-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Dialer alerts"
            required
            minLength={2}
            maxLength={40}
          />
        </div>
        <Button type="submit">
          <PlusIcon /> Add bot
        </Button>
      </form>
      {bots.length === 0 ? (
        <EmptyState
          icon={BotIcon}
          title="No bots yet"
          description="A bot posts into the channels you add it to, from other systems: through its API token, an incoming webhook URL, or by answering slash commands."
        />
      ) : (
        bots.map((b) => <BotCard key={b.id} slug={slug} appUrl={appUrl} bot={b} channels={channels} onSecret={setSecret} />)
      )}
      <ApiHelp appUrl={appUrl} />
    </div>
  );
}

/** Turns the optional AI assistant on or off for the workspace. */
function AssistantCard({ slug, initial }: { slug: string; initial: { configured: boolean; enabled: boolean } }) {
  const [state, setState] = useState(initial);
  const [busy, setBusy] = useState(false);
  const toggle = async () => {
    setBusy(true);
    try {
      setState(
        await api<{ configured: boolean; enabled: boolean }>(`/api/w/${slug}/admin/assistant`, {
          method: "PATCH",
          body: { enabled: !state.enabled },
        }),
      );
      toast.success(state.enabled ? "Assistant turned off." : "Assistant turned on.");
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card role="region" aria-label="AI assistant">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <SparklesIcon className="size-4" aria-hidden /> AI assistant
          <Badge variant={state.enabled ? "default" : "secondary"}>{state.enabled ? "On" : "Off"}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3 text-sm">
        <p className="text-muted-foreground">
          Lets members (not guests) summarize unread messages, draft a reply, and pull out action items in chats they belong to.
          When used, that chat&apos;s recent text is sent to Anthropic&apos;s Claude API, with CNIC, SSN and card numbers removed
          first. Each use is written to the audit log (without the text). Nothing is sent unless someone asks.
        </p>
        {!state.configured ? (
          <p className="text-warning">To turn it on, set ANTHROPIC_API_KEY on the web server and restart it.</p>
        ) : null}
        <label className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={state.enabled}
            aria-label="Assistant on"
            disabled={busy || (!state.configured && !state.enabled)}
            onClick={() => void toggle()}
            className="group relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent bg-input transition-colors focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 aria-checked:bg-primary"
          >
            <span className="pointer-events-none block size-5 rounded-full bg-background shadow-sm transition-transform group-aria-checked:translate-x-5 rtl:group-aria-checked:-translate-x-5" />
          </button>
          <span>Assistant on</span>
        </label>
      </CardContent>
    </Card>
  );
}

function BotCard({
  slug,
  appUrl,
  bot,
  channels,
  onSecret,
}: {
  slug: string;
  appUrl: string;
  bot: BotDTO;
  channels: Channel[];
  onSecret: (s: { label: string; value: string }) => void;
}) {
  const router = useRouter();
  const base = `/api/w/${slug}/admin/bots/${bot.id}`;
  const [desc, setDesc] = useState(bot.description);
  const [url, setUrl] = useState(bot.outgoingUrl ?? "");
  const [events, setEvents] = useState(bot.events.includes("message.created"));
  const [picked, setPicked] = useState(new Set(bot.channels.map((c) => c.id)));
  const [hookChannel, setHookChannel] = useState("");
  const [cmd, setCmd] = useState({ command: "", usage: "", description: "" });
  const [showSecret, setShowSecret] = useState(false);
  const call = async <T,>(path: string, method: string, body?: unknown, ok?: string): Promise<T | null> => {
    try {
      const r = await api<T>(`${base}${path}`, { method, ...(body !== undefined ? { body } : {}) });
      if (ok) toast.success(ok);
      router.refresh();
      return r;
    } catch (e) {
      toast.error((e as Error).message);
      return null;
    }
  };
  // Channels it is in that this admin cannot see in the list (private ones they are not in) stay as they are.
  const hidden = bot.channels.filter((c) => !channels.some((x) => x.id === c.id));

  return (
    <Card role="region" aria-label={bot.name}>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <BotIcon className="size-5" aria-hidden /> {bot.name}
          {bot.active ? null : <Badge variant="outline">Off</Badge>}
        </CardTitle>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => void call("", "PATCH", { active: !bot.active }, bot.active ? "Bot turned off." : "Bot turned on.")}
          >
            {bot.active ? "Turn off" : "Turn on"}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              if (!confirm(`Make a new API token for ${bot.name}? The current one stops working at once.`)) return;
              const r = await call<{ token: string }>("/token", "POST");
              if (r) onSecret({ label: `API token for ${bot.name}`, value: r.token });
            }}
          >
            <KeyRoundIcon /> New token
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => {
              if (confirm(`Remove ${bot.name}? Its token, webhooks and commands stop working. Its past messages stay.`))
                void call("", "DELETE", undefined, "Bot removed.");
            }}
          >
            Remove
          </Button>
        </div>
      </CardHeader>
      <CardContent className="grid gap-5 text-sm">
        <p className="text-muted-foreground">
          API token ends in <span className="font-mono">…{bot.tokenHint ?? "—"}</span>
        </p>

        <section className="grid gap-2" aria-label={`${bot.name}: description and outgoing URL`}>
          <div className="grid gap-1">
            <Label htmlFor={`desc-${bot.id}`}>Description</Label>
            <Input id={`desc-${bot.id}`} value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={300} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`url-${bot.id}`}>Outgoing URL (events and slash commands are sent here)</Label>
            <Input
              id={`url-${bot.id}`}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/teamhub"
              maxLength={500}
            />
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={events} onChange={(e) => setEvents(e.target.checked)} />
            Send new messages in its channels to the outgoing URL
          </label>
          <div>
            <Button
              size="sm"
              onClick={() =>
                void call(
                  "",
                  "PATCH",
                  { description: desc, outgoingUrl: url || null, events: events ? ["message.created"] : [] },
                  "Saved.",
                )
              }
            >
              Save
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Requests carry <code>X-TeamHub-Timestamp</code> and{" "}
            <code>X-TeamHub-Signature: v1=HMAC-SHA256(secret, timestamp + &quot;.&quot; + body)</code>.{" "}
            <button type="button" className="underline" onClick={() => setShowSecret((v) => !v)}>
              {showSecret ? "Hide" : "Show"} signing secret
            </button>
            {showSecret ? <code className="ms-1 break-all">{bot.signingSecret}</code> : null}
          </p>
        </section>

        <fieldset className="grid gap-2">
          <legend className="mb-1 font-semibold">Channels</legend>
          <p className="text-xs text-muted-foreground">
            The bot can read and post in these. Members see a note when it is added or removed.
          </p>
          <div className="grid max-h-48 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
            {channels.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={picked.has(c.id)}
                  onChange={(e) => {
                    const next = new Set(picked);
                    if (e.target.checked) next.add(c.id);
                    else next.delete(c.id);
                    setPicked(next);
                  }}
                />
                <span className="truncate">
                  {c.private ? "🔒" : "#"} {c.name}
                </span>
              </label>
            ))}
          </div>
          {hidden.length ? (
            <p className="text-xs text-muted-foreground">Also in {hidden.length} private channel(s) you are not in.</p>
          ) : null}
          <div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void call("", "PATCH", { channelIds: [...picked, ...hidden.map((h) => h.id)] }, "Channels saved.")}
            >
              Save channels
            </Button>
          </div>
        </fieldset>

        <section className="grid gap-2" aria-label={`${bot.name}: incoming webhooks`}>
          <h4 className="font-semibold">Incoming webhooks</h4>
          {bot.hooks.length ? (
            <ul className="grid gap-1">
              {bot.hooks.map((h) => (
                <li key={h.id} className="flex flex-wrap items-center gap-2">
                  <span>#{h.conversationName}</span>
                  <span className="font-mono text-xs text-muted-foreground">…{h.tokenHint}</span>
                  <span className="text-xs text-muted-foreground">
                    {h.lastUsedAt ? `last used ${new Date(h.lastUsedAt).toLocaleString()}` : "not used yet"}
                  </span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete webhook for ${h.conversationName}`}
                    onClick={() => void call(`/hooks/${h.id}`, "DELETE", undefined, "Webhook deleted.")}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <NativeSelect
              aria-label={`Channel for a new ${bot.name} webhook`}
              value={hookChannel}
              onChange={(e) => setHookChannel(e.target.value)}
              className="w-56"
            >
              <option value="">Choose a channel…</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
            <Button
              size="sm"
              variant="outline"
              disabled={!hookChannel}
              onClick={async () => {
                const r = await call<{ token: string }>("/hooks", "POST", { conversationId: hookChannel });
                if (r) {
                  setHookChannel("");
                  onSecret({ label: "Webhook URL", value: `${appUrl}/api/hooks/${r.token}` });
                }
              }}
            >
              <PlusIcon /> Add webhook
            </Button>
          </div>
        </section>

        <section className="grid gap-2" aria-label={`${bot.name}: slash commands`}>
          <h4 className="font-semibold">Slash commands</h4>
          {bot.commands.length ? (
            <ul className="grid gap-1">
              {bot.commands.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono">
                    /{c.command} {c.usage}
                  </span>
                  <span className="text-muted-foreground">{c.description}</span>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete /${c.command}`}
                    onClick={() => void call(`/commands/${c.id}`, "DELETE", undefined, "Command deleted.")}
                  >
                    <Trash2Icon />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <form
            className="flex flex-wrap gap-2"
            aria-label={`New command for ${bot.name}`}
            onSubmit={async (e) => {
              e.preventDefault();
              if (await call("/commands", "POST", cmd, `/${cmd.command.replace(/^\//, "")} added.`))
                setCmd({ command: "", usage: "", description: "" });
            }}
          >
            <Input
              aria-label="Command"
              placeholder="/ticket"
              className="w-32 font-mono"
              value={cmd.command}
              onChange={(e) => setCmd({ ...cmd, command: e.target.value })}
              required
            />
            <Input
              aria-label="Usage hint"
              placeholder="<problem>"
              className="w-36"
              value={cmd.usage}
              onChange={(e) => setCmd({ ...cmd, usage: e.target.value })}
            />
            <Input
              aria-label="What it does"
              placeholder="Open an IT ticket"
              className="w-56"
              value={cmd.description}
              onChange={(e) => setCmd({ ...cmd, description: e.target.value })}
            />
            <Button size="sm" variant="outline" type="submit" disabled={!bot.outgoingUrl}>
              <PlusIcon /> Add command
            </Button>
          </form>
          {!bot.outgoingUrl ? (
            <p className="text-xs text-muted-foreground">Set an outgoing URL first: commands are answered there.</p>
          ) : null}
        </section>

        {bot.deliveries.length ? (
          <section className="grid gap-1" aria-label={`${bot.name}: recent deliveries`}>
            <h4 className="font-semibold">Recent deliveries</h4>
            <ul className="grid gap-0.5 text-xs">
              {bot.deliveries.map((d) => (
                <li key={d.id} className="flex flex-wrap gap-2">
                  <span className="text-muted-foreground">{new Date(d.createdAt).toLocaleString()}</span>
                  <span>{d.event}</span>
                  <Badge variant={d.status === "DELIVERED" ? "secondary" : d.status === "FAILED" ? "destructive" : "outline"}>
                    {d.status === "DELIVERED" ? "Delivered" : d.status === "FAILED" ? "Failed" : "Retrying"}
                  </Badge>
                  {d.statusCode ? <span>HTTP {d.statusCode}</span> : null}
                  {d.error && d.status !== "DELIVERED" ? <span className="text-muted-foreground">{d.error}</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ApiHelp({ appUrl }: { appUrl: string }) {
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-semibold">Using the bot API</summary>
      <div className="mt-2 grid gap-2 text-muted-foreground">
        <p>
          Send the token as <code>Authorization: Bearer thb_…</code>. A bot works only in the channels it was added to.
        </p>
        <pre className="overflow-x-auto rounded bg-muted p-2 text-xs">
          {`GET  ${appUrl}/api/bot/v1/me
GET  ${appUrl}/api/bot/v1/conversations
GET  ${appUrl}/api/bot/v1/conversations/<id>/messages?limit=20
POST ${appUrl}/api/bot/v1/conversations/<id>/messages   {"text": "…", "threadId"?: "…", "clientMsgId"?: "…"}
POST ${appUrl}/api/hooks/<webhook token>                {"text": "…"}`}
        </pre>
        <p>
          Slash commands POST <code>{`{"type":"command","command","text","user","conversation"}`}</code> to the outgoing URL and
          wait up to 5 seconds for <code>{`{"text": "…", "visibility": "ephemeral" | "channel"}`}</code>. New messages arrive as{" "}
          <code>{`{"type":"message.created", ...}`}</code>, retried up to 5 times if your server does not answer 2xx.
        </p>
      </div>
    </details>
  );
}
