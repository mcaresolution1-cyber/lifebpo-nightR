"use client";

import type { HrAudienceDTO, HrEmailDTO } from "@teamhub/core";
import { CheckCircle2Icon, ClockIcon, MailXIcon, SearchIcon, SendIcon, UsersIcon, XCircleIcon, XIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusPill } from "@/components/ui/status-pill";
import { api } from "@/lib/chat/api-client";
import { cn } from "@/lib/utils";

const KIND: Record<string, string> = {
  DEPARTMENT: "Department",
  LOCATION: "Location",
  CAMPAIGN: "Campaign",
};

export function HrEmail({
  slug,
  audience,
  history,
  ready,
}: {
  slug: string;
  audience: HrAudienceDTO;
  history: HrEmailDTO[];
  ready: boolean;
}) {
  const router = useRouter();
  const [everyone, setEveryone] = useState(false);
  const [people, setPeople] = useState<Set<string>>(new Set());
  const [teams, setTeams] = useState<Set<string>>(new Set());
  const [q, setQ] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  const recipients = useMemo(() => {
    if (everyone) return audience.people.length;
    const ids = new Set(people);
    for (const t of audience.teams) if (teams.has(t.id)) for (const id of t.memberIds) ids.add(id);
    const active = new Set(audience.people.map((p) => p.userId));
    return [...ids].filter((id) => active.has(id)).length;
  }, [everyone, people, teams, audience]);

  const needle = q.trim().toLowerCase();
  const matchPeople = audience.people.filter(
    (p) => !needle || p.name.toLowerCase().includes(needle) || p.email.toLowerCase().includes(needle),
  );
  const matchTeams = audience.teams.filter((t) => !needle || t.name.toLowerCase().includes(needle));
  const toggle = (set: Set<string>, id: string, apply: (s: Set<string>) => void) => {
    const next = new Set(set);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    apply(next);
  };
  const chips = [
    ...audience.teams.filter((t) => teams.has(t.id)).map((t) => ({ id: t.id, label: t.name, team: true })),
    ...audience.people.filter((p) => people.has(p.userId)).map((p) => ({ id: p.userId, label: p.name, team: false })),
  ];

  async function send() {
    try {
      const r = await api<{ recipients: number }>(`/api/w/${slug}/hr-email`, {
        method: "POST",
        body: { everyone, userIds: [...people], teamIds: [...teams], subject, body },
      });
      toast.success(`Sending to ${r.recipients} ${r.recipients === 1 ? "person" : "people"}.`);
      setSubject("");
      setBody("");
      setPeople(new Set());
      setTeams(new Set());
      setEveryone(false);
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const canSend = ready && recipients > 0 && subject.trim() && body.trim();

  return (
    <div className="grid gap-6">
      {!ready ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm">
          <MailXIcon className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          Email is not set up yet. A Super Admin or Admin sets the mail server in Admin console → Email.
        </p>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>New email</CardTitle>
          <CardDescription>
            Each person gets their own copy, starting with their name; nobody sees who else it went to. Replies go to your
            address. The email is kept here and in the audit log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
            }}
          >
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">To</legend>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="audience"
                  className="size-4 accent-primary"
                  checked={everyone}
                  onChange={() => setEveryone(true)}
                />
                Everyone ({audience.people.length} people)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="audience"
                  className="size-4 accent-primary"
                  checked={!everyone}
                  onChange={() => setEveryone(false)}
                />
                Choose people and teams
              </label>
            </fieldset>

            {!everyone ? (
              <div className="grid gap-2 rounded-lg border p-3">
                {chips.length ? (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Chosen">
                    {chips.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 rounded-full bg-primary/12 py-0.5 ps-2.5 pe-1.5 text-xs font-medium text-primary hover:bg-primary/20"
                          aria-label={`Remove ${c.label}`}
                          onClick={() => (c.team ? toggle(teams, c.id, setTeams) : toggle(people, c.id, setPeople))}
                        >
                          {c.team ? <UsersIcon className="size-3" aria-hidden /> : null}
                          {c.label}
                          <XIcon className="size-3" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="relative">
                  <SearchIcon
                    className="pointer-events-none absolute start-2.5 top-2.5 size-4 text-muted-foreground"
                    aria-hidden
                  />
                  <Input
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search people and teams"
                    aria-label="Search people and teams"
                    className="ps-8"
                  />
                </div>
                <div className="grid max-h-72 gap-3 overflow-y-auto sm:grid-cols-2">
                  <div>
                    <p className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Teams</p>
                    {matchTeams.length ? (
                      <ul className="grid gap-0.5">
                        {matchTeams.map((t) => (
                          <li key={t.id}>
                            <label className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted">
                              <input
                                type="checkbox"
                                className="size-4 accent-primary"
                                checked={teams.has(t.id)}
                                onChange={() => toggle(teams, t.id, setTeams)}
                              />
                              <span className="min-w-0 flex-1 truncate">{t.name}</span>
                              <span className="text-xs text-muted-foreground">
                                {KIND[t.kind] ?? t.kind} · {t.memberIds.length}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="px-1.5 text-xs text-muted-foreground">No teams match.</p>
                    )}
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">People</p>
                    {matchPeople.length ? (
                      <ul className="grid gap-0.5">
                        {matchPeople.slice(0, 200).map((p) => (
                          <li key={p.userId}>
                            <label className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-muted">
                              <input
                                type="checkbox"
                                className="size-4 accent-primary"
                                checked={people.has(p.userId)}
                                onChange={() => toggle(people, p.userId, setPeople)}
                              />
                              <span className="min-w-0 flex-1 truncate">{p.name}</span>
                              <span className="truncate text-xs text-muted-foreground">{p.email}</span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="px-1.5 text-xs text-muted-foreground">No people match.</p>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

            <div className="grid gap-1.5">
              <Label htmlFor="hr-subject">Subject</Label>
              <Input id="hr-subject" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="hr-body">Message</Label>
              <textarea
                id="hr-body"
                value={body}
                maxLength={20_000}
                rows={9}
                onChange={(e) => setBody(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-hidden focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/20"
                placeholder="Leave a blank line between paragraphs."
              />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <ConfirmButton
                label={
                  <>
                    <SendIcon aria-hidden /> Send
                  </>
                }
                title={`Send to ${recipients} ${recipients === 1 ? "person" : "people"}?`}
                description={`“${subject.trim()}” will be emailed to each of them. This cannot be undone.`}
                confirmLabel="Send"
                disabled={!canSend}
                onConfirm={send}
              />
              <p className="text-sm text-muted-foreground" data-testid="hr-recipient-count">
                {recipients ? `Goes to ${recipients} ${recipients === 1 ? "person" : "people"}` : "Choose who to send it to"}
              </p>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sent</CardTitle>
          <CardDescription>The last 50 HR emails and how many arrived.</CardDescription>
        </CardHeader>
        <CardContent>
          {history.length ? (
            <ul className="grid gap-2" data-testid="hr-email-history">
              {history.map((h) => (
                <li key={h.id}>
                  <details className="group rounded-lg border">
                    <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
                      <span className="min-w-0 flex-1 truncate font-medium">{h.subject}</span>
                      <span className="text-xs text-muted-foreground">
                        {h.sentBy} ·{" "}
                        {new Date(h.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                      </span>
                      <StatusPill tone="success" icon={CheckCircle2Icon}>
                        {h.sent}/{h.recipients} sent
                      </StatusPill>
                      {h.pending ? (
                        <StatusPill tone="info" icon={ClockIcon}>
                          {h.pending} sending
                        </StatusPill>
                      ) : null}
                      {h.failed ? (
                        <StatusPill tone="danger" icon={XCircleIcon}>
                          {h.failed} failed
                        </StatusPill>
                      ) : null}
                    </summary>
                    <p className={cn("border-t px-3 py-2 text-sm whitespace-pre-wrap")}>{h.body}</p>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon={SendIcon} title="Nothing sent yet" />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
