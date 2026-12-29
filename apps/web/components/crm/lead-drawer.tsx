"use client";

import { MessageSquareIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { LEAD_STATUS_LABEL, type LeadDetailDTO, money, OUTCOME_STATUSES, type OutcomeStatus } from "@teamhub/core/crm-types";
import type { SecretField } from "@teamhub/core/crm-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyIcon, DownloadIcon, EyeIcon, PencilIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { keys } from "@/lib/chat/keys";
import { cn } from "@/lib/utils";
import { crmApi } from "./crm-api";
import { dateTime, StatusBadge } from "./lead-ui";
import { NightrrLoader } from "@/components/brand";

type People = {
  writers: { userId: string; name: string; agencyId?: string | null }[];
  closers: { userId: string; name: string }[];
  agencies?: { id: string; name: string }[];
  /** Set for a partner agency's manager: the picker lists only the agency's queue and writers. */
  agencyManager?: boolean;
};

const EVENT_LABEL: Record<string, string> = {
  created: "Opened the application",
  edited: "Edited details",
  submitted: "Submitted for review",
  resubmitted: "Resubmitted after fixes",
  assigned: "Assigned",
  reassigned: "Reassigned",
  outcome: "Recorded an outcome",
  status: "Changed the status",
  returned: "Returned to the closer",
  reopened: "Reopened",
  revealed: "Viewed a secure field",
  downloaded: "Downloaded",
  dnc_uploaded: "Uploaded the DNC screenshot",
};

/** Lead detail as a side drawer: summary, ownership, workflow actions, details, audit trail and comments. */
export function LeadDrawer({ slug, id, onClose }: { slug: string; id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const base = `/api/w/${slug}/crm/leads/${encodeURIComponent(id)}`;
  const q = useQuery({ queryKey: keys.crm(slug, "lead", id), queryFn: () => crmApi<LeadDetailDTO>(base) });
  const d = q.data;
  const people = useQuery({
    queryKey: keys.crm(slug, "people"),
    queryFn: () => crmApi<People>(`/api/w/${slug}/crm/people`),
    enabled: !!d?.rights.assign,
    staleTime: 60_000,
  });
  const act = useMutation({
    mutationFn: (body: Record<string, unknown>) => crmApi(`${base}/actions`, { method: "POST", body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.crm(slug) }),
    onError: (e: Error) => toast.error(e.message),
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-label={`Lead ${id}`}
      className="fixed inset-y-0 end-0 z-40 flex w-full flex-col border-s bg-background shadow-xl sm:w-[560px]"
    >
      <header className="flex items-start gap-3 border-b bg-slate-900 p-4 text-white">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 font-mono text-sm hover:underline"
            onClick={() => navigator.clipboard.writeText(id).then(() => toast.success("Lead ID copied"))}
          >
            {id} <CopyIcon className="size-3.5" />
          </button>
          <p className="truncate text-base font-semibold">{d?.clientName || "Unnamed client"}</p>
        </div>
        <Button size="icon-sm" variant="ghost" className="text-white hover:bg-white/10" onClick={onClose} aria-label="Close">
          <XIcon />
        </Button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {q.isLoading ? <NightrrLoader className="py-16" /> : null}
        {q.error ? <p className="p-4 text-sm text-destructive">{q.error.message}</p> : null}
        {d ? (
          <div className="grid gap-5 p-4">
            <div className="grid grid-cols-2 gap-3 text-sm">
              <Info label="Status">
                <StatusBadge lead={d} />
              </Info>
              <Info label="Follow-up">{dateTime(d.followUpAt)}</Info>
              <Info label="Closer → Writing agent">
                {d.closer.name} →{" "}
                {d.writer?.name ??
                  (d.agency ? (
                    <span className="text-muted-foreground">{d.agency.name} queue</span>
                  ) : (
                    <span className="text-muted-foreground">Unassigned</span>
                  ))}
                {d.writer && d.agency ? <span className="text-muted-foreground"> · {d.agency.name}</span> : null}
              </Info>
              <Info label="Team">{d.teamName ?? "—"}</Info>
              <Info label="Submitted">{dateTime(d.submittedAt)}</Info>
              <Info label="Assigned">{dateTime(d.assignedAt)}</Info>
              {d.carrier ? <Info label="Primary carrier">{d.carrier}</Info> : null}
              {d.carrier ? (
                <Info label="Backup carrier">
                  {d.backupCarrier ?? <span className="text-muted-foreground">No backup carrier</span>}
                </Info>
              ) : null}
              {d.monthlyPremiumCents != null ? (
                <Info label="Premium / face">
                  {money(d.monthlyPremiumCents)}/mo · {money(d.faceAmountCents)}
                </Info>
              ) : null}
            </div>

            {d.limited ? (
              <p className="rounded-md bg-muted p-3 text-sm">
                This application is with review. You can see its status here; the details open again if it is returned to you.
              </p>
            ) : null}
            {d.returned && d.returnReason ? (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                <p className="font-medium">Returned to the closer</p>
                <p>{d.returnReason}</p>
              </div>
            ) : null}

            <Actions slug={slug} d={d} people={people.data} act={(b) => act.mutateAsync(b)} busy={act.isPending} />

            {d.form && d.masks ? <Details slug={slug} d={d} /> : null}

            {!d.limited ? (
              <>
                <Comments d={d} add={(body) => act.mutateAsync({ action: "comment", body })} />
                <section>
                  <h3 className="mb-2 text-sm font-semibold">Audit trail</h3>
                  <ol className="grid gap-2 border-s ps-4 text-sm">
                    {d.events.map((e) => (
                      <li key={e.id} className="relative">
                        <span className="absolute top-1.5 -start-[21px] size-2 rounded-full bg-emerald-600" />
                        <p>
                          <span className="font-medium">{e.actor.name}</span> · {EVENT_LABEL[e.kind] ?? e.kind}
                          {e.fromStatus && e.toStatus ? (
                            <span className="text-muted-foreground">
                              {" "}
                              ({LEAD_STATUS_LABEL[e.fromStatus]} → {LEAD_STATUS_LABEL[e.toStatus]})
                            </span>
                          ) : e.toStatus ? (
                            <span className="text-muted-foreground"> ({LEAD_STATUS_LABEL[e.toStatus]})</span>
                          ) : null}
                        </p>
                        {e.note ? <p className="text-muted-foreground">{e.note}</p> : null}
                        <p className="text-xs text-muted-foreground">{dateTime(e.createdAt)}</p>
                      </li>
                    ))}
                  </ol>
                </section>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}

function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-0.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span>{children}</span>
    </div>
  );
}

const OUTCOME_LABEL: Record<OutcomeStatus, string> = {
  VERIFIED: "Verified",
  CALL_AGAIN: "Call again",
  SCHEDULED_CALL: "Scheduled Call",
  UNABLE_TO_CONTACT: "Unable to contact",
  NOT_INTERESTED: "Not interested",
  DEAL_CLOSED: "Deal Closed",
};

function Actions({
  slug,
  d,
  people,
  act,
  busy,
}: {
  slug: string;
  d: LeadDetailDTO;
  people: People | undefined;
  act: (body: Record<string, unknown>) => Promise<unknown>;
  busy: boolean;
}) {
  const [outcome, setOutcome] = useState<OutcomeStatus | null>(null);
  const [at, setAt] = useState("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState<{ kind: "return" | "reopen"; text: string } | null>(null);
  const r = d.rights;
  if (!r.edit && !r.assign && !r.outcome && !r.returnToCloser && !r.reopen && !r.download) return null;
  const needsTime = outcome === "CALL_AGAIN" || outcome === "SCHEDULED_CALL";
  return (
    <section className="grid gap-3 rounded-lg border p-3">
      <div className="flex flex-wrap gap-2">
        {r.edit ? (
          <Button asChild size="sm" variant="outline">
            <Link href={`/w/${slug}/crm/apply/${encodeURIComponent(d.id)}`}>
              <PencilIcon /> Edit details
            </Link>
          </Button>
        ) : null}
        {r.download ? (
          <Button asChild size="sm" variant="outline">
            <a href={`/api/w/${slug}/crm/leads/${encodeURIComponent(d.id)}/pdf`}>
              <DownloadIcon /> Download PDF
            </a>
          </Button>
        ) : null}
        {r.returnToCloser ? (
          <Button size="sm" variant="outline" onClick={() => setReason({ kind: "return", text: "" })}>
            Return to closer
          </Button>
        ) : r.outcome && d.status === "AWAITING_REVIEW" ? (
          // Returning is possible only once a status is marked below.
          <Button size="sm" variant="outline" disabled title="Mark a status first, then return it to the closer.">
            Return to closer
          </Button>
        ) : null}
        {r.reopen ? (
          <Button size="sm" variant="outline" onClick={() => setReason({ kind: "reopen", text: "" })}>
            Reopen
          </Button>
        ) : null}
      </div>

      {r.assign ? <AssignPicker d={d} people={people} busy={busy} act={act} /> : null}

      {r.outcome ? (
        <div className="grid gap-2">
          <span className="text-sm font-medium">Call outcome</span>
          <div className="flex flex-wrap gap-1.5">
            {OUTCOME_STATUSES.map((s) => (
              <Button
                key={s}
                size="sm"
                variant={outcome === s ? "default" : "outline"}
                className={cn(s === "DEAL_CLOSED" && outcome !== s && "border-emerald-600 text-emerald-700")}
                onClick={() => setOutcome(outcome === s ? null : s)}
                aria-pressed={outcome === s}
              >
                {OUTCOME_LABEL[s]}
              </Button>
            ))}
          </div>
          {outcome ? (
            <form
              className="grid gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                await act({
                  action: "outcome",
                  status: outcome,
                  at: needsTime && at ? new Date(at).toISOString() : undefined,
                  note: note || undefined,
                });
                toast.success(`${OUTCOME_LABEL[outcome]} recorded`);
                setOutcome(null);
                setAt("");
                setNote("");
              }}
            >
              {needsTime ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="follow-up">Follow-up date and time</Label>
                  <Input id="follow-up" type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required />
                </div>
              ) : null}
              <Input
                aria-label="Note (optional)"
                placeholder="Note (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div>
                <Button type="submit" size="sm" disabled={busy}>
                  Save outcome
                </Button>
              </div>
            </form>
          ) : null}
        </div>
      ) : null}

      {reason ? (
        <form
          className="grid gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await act({ action: reason.kind, reason: reason.text });
            toast.success(reason.kind === "return" ? "Returned to the closer" : "Reopened");
            setReason(null);
          }}
        >
          <Label htmlFor="reason">
            {reason.kind === "return" ? "What does the closer need to fix?" : "Why reopen this lead?"}
          </Label>
          <textarea
            id="reason"
            rows={3}
            required
            minLength={3}
            value={reason.text}
            onChange={(e) => setReason({ ...reason, text: e.target.value })}
            className="rounded-md border bg-background px-3 py-2 text-sm"
          />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              {reason.kind === "return" ? "Return to closer" : "Reopen"}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setReason(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

function Details({ slug, d }: { slug: string; d: LeadDetailDTO }) {
  const f = d.form!;
  const m = d.masks!;
  const [shown, setShown] = useState<Partial<Record<SecretField, string>>>({});
  const [dncUrl, setDncUrl] = useState<string | null>(null);
  async function reveal(field: SecretField) {
    try {
      const r = await crmApi<{ value: string }>(`/api/w/${slug}/crm/leads/${encodeURIComponent(d.id)}/actions`, {
        method: "POST",
        body: { action: "reveal", field },
      });
      setShown((s) => ({ ...s, [field]: r.value }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not show the value.");
    }
  }
  const sec = (field: SecretField) =>
    shown[field] !== undefined ? (
      <span className="font-mono">{shown[field] || "—"}</span>
    ) : m[field] ? (
      <span className="inline-flex items-center gap-1.5">
        <span className="font-mono">{m[field]}</span>
        {d.rights.reveal ? (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => reveal(field)}
            aria-label="Show (logged)"
          >
            <EyeIcon className="size-3.5" />
          </button>
        ) : null}
      </span>
    ) : (
      "—"
    );
  const rows: [string, ReactNode][][] = [
    [
      ["Full legal name", f.customer.fullName],
      ["Phone", f.customer.phone],
      ["Email", f.customer.email],
      [
        "Date of birth",
        <>
          {sec("dob")} {d.age != null ? <span className="text-muted-foreground">(age {d.age})</span> : null}
        </>,
      ],
      ["SSN", sec("ssn")],
      ["Birth state", f.customer.birthState],
      ["Address", [f.customer.address, f.customer.city, f.customer.state, f.customer.zip].filter(Boolean).join(", ")],
      ["Height / weight", [f.customer.height, f.customer.weight && `${f.customer.weight} lbs`].filter(Boolean).join(" · ")],
      ["Smoker", f.customer.smoker === "YES" ? "Yes" : f.customer.smoker === "NO" ? "No" : ""],
    ],
    [
      ["Physician", f.doctor.name],
      ["Doctor's phone", f.doctor.phone],
      ["Clinic", [f.doctor.clinic, f.doctor.clinicAddress].filter(Boolean).join(" · ")],
      ["Health and medications", sec("medical")],
    ],
    f.beneficiaries.flatMap((b, i): [string, ReactNode][] => [
      [i ? "Secondary beneficiary" : "Primary beneficiary", [b.fullName, b.relationship].filter(Boolean).join(" · ")],
      ["Beneficiary DOB", sec(i ? "beneficiaryDob1" : "beneficiaryDob0")],
      ["Beneficiary contact", [b.phone, b.address].filter(Boolean).join(" · ")],
    ]),
    ...(d.packet?.length
      ? [
          d.packet.map((q): [string, ReactNode] => [
            q.removed ? `${q.label} (question since removed)` : q.label,
            q.answer === null ? (
              <span className="text-muted-foreground">Hidden</span>
            ) : (
              q.answer || <span className={q.required ? "text-destructive" : "text-muted-foreground"}>Not answered</span>
            ),
          ]),
        ]
      : []),
    [
      ["Plan type", f.plan.planType],
      ["Bank", [f.banking.bankName, f.banking.bankAddress].filter(Boolean).join(" · ")],
      ["Account title", f.banking.accountTitle],
      ["Routing number", sec("routing")],
      ["Account number", sec("account")],
      ["Account type", f.banking.accountType === "CHECKING" ? "Checking" : f.banking.accountType === "SAVINGS" ? "Savings" : ""],
      ["Draft date / future draft", [f.banking.draftDate, f.banking.futureDraftDate].filter(Boolean).join(" · ")],
      ["Closer comments", f.comments],
    ],
  ];
  return (
    <section className="grid gap-3">
      <h3 className="text-sm font-semibold">Details</h3>
      <div className="flex items-center gap-3 rounded-md border p-3 text-sm">
        <span className="font-medium">DNC screenshot</span>
        {d.dnc && !d.rights.reveal ? (
          <span className="text-muted-foreground">On file (hidden)</span>
        ) : d.dnc ? (
          dncUrl ? (
            <a href={dncUrl} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived signed link */}
              <img src={dncUrl} alt="DNC screenshot" className="h-20 max-w-40 rounded border object-contain" />
            </a>
          ) : (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                crmApi<{ url: string }>(`/api/w/${slug}/crm/leads/${encodeURIComponent(d.id)}/dnc-link`)
                  .then((r) => setDncUrl(r.url))
                  .catch((e: Error) => toast.error(e.message))
              }
            >
              View
            </Button>
          )
        ) : (
          <span className="text-destructive">Missing</span>
        )}
      </div>
      {rows.map((group, i) => (
        <dl key={i} className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-1.5 rounded-md border p-3 text-sm">
          {group.map(([k, v], j) => (
            <div key={`${j}-${k}`} className="contents">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="break-words whitespace-pre-wrap">{v || "—"}</dd>
            </div>
          ))}
        </dl>
      ))}
    </section>
  );
}

function Comments({ d, add }: { d: LeadDetailDTO; add: (body: string) => Promise<unknown> }) {
  const [text, setText] = useState("");
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">Comments</h3>
      {d.comments.length ? (
        <ul className="grid gap-2">
          {d.comments.map((c) => (
            <li key={c.id} className="rounded-md bg-muted p-2 text-sm">
              <p className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">{c.author.name}</span> · {dateTime(c.createdAt)}
              </p>
              <p className="whitespace-pre-wrap">{c.body}</p>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          compact
          icon={MessageSquareIcon}
          title="No comments yet"
          description="Notes for the closer and reviewer appear here."
        />
      )}
      {d.rights.comment ? (
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim()) return;
            await add(text.trim());
            setText("");
          }}
        >
          <Input
            aria-label="Add a comment"
            placeholder="Add a comment"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={2000}
          />
          <Button type="submit" size="sm" variant="outline">
            Post
          </Button>
        </form>
      ) : null}
    </section>
  );
}

/**
 * Who works the lead: one of the company's writing agents, a partner agency's queue (its manager shares it out), or
 * one of the agency's writers. An agency manager sees only the agency's queue and writers.
 */
function AssignPicker({
  d,
  people,
  busy,
  act,
}: {
  d: LeadDetailDTO;
  people: People | undefined;
  busy: boolean;
  act: (body: Record<string, unknown>) => Promise<unknown>;
}) {
  const agencies = people?.agencies ?? [];
  const value = d.writer ? `w:${d.writer.id}` : d.agency ? `a:${d.agency.id}` : "";
  const known = people?.writers.some((w) => w.userId === d.writer?.id);
  const own = (people?.writers ?? []).filter((w) => !w.agencyId);
  const managerView = !!people?.agencyManager && !!d.agency;
  function choose(v: string) {
    const body = v.startsWith("w:")
      ? { writerId: v.slice(2) }
      : v.startsWith("a:")
        ? { writerId: null, agencyId: v.slice(2) }
        : { writerId: null, agencyId: null };
    void act({ action: "assign", ...body }).then(() => toast.success("Assignment saved"));
  }
  return (
    <div className="grid gap-1.5">
      <Label htmlFor="assign-writer">Writing agent</Label>
      <NativeSelect id="assign-writer" value={value} disabled={busy} onChange={(e) => choose(e.target.value)}>
        {managerView ? (
          <option value={`a:${d.agency!.id}`}>{d.agency!.name} queue (not shared out yet)</option>
        ) : (
          <option value="">Unassigned</option>
        )}
        {d.writer && !known ? <option value={`w:${d.writer.id}`}>{d.writer.name}</option> : null}
        {managerView ? (
          people?.writers.map((w) => (
            <option key={w.userId} value={`w:${w.userId}`}>
              {w.name}
            </option>
          ))
        ) : (
          <>
            {own.length ? (
              <optgroup label="Our writing agents">
                {own.map((w) => (
                  <option key={w.userId} value={`w:${w.userId}`}>
                    {w.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {agencies.map((a) => (
              <optgroup key={a.id} label={a.name}>
                <option value={`a:${a.id}`}>{a.name} queue: their manager shares it out</option>
                {(people?.writers ?? [])
                  .filter((w) => w.agencyId === a.id)
                  .map((w) => (
                    <option key={w.userId} value={`w:${w.userId}`}>
                      {w.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </>
        )}
      </NativeSelect>
    </div>
  );
}
