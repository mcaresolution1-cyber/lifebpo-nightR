"use client";

import type { LeadDTO, LeadEventDTO } from "@teamhub/core";
import type { LeadStage } from "@teamhub/db";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangleIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon,
  PhoneOffIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api, ApiError } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";
import { cn } from "@/lib/utils";
import { Empty, type Option, PageHeader, Tabs, useZonedFormat } from "./common";
import { STAGE_LABEL, STAGE_TONE, STAGES } from "./stages";

const CHECK_LABEL: Record<LeadDTO["numberCheck"]["status"], string> = {
  PENDING: msg("Not checked yet"),
  CLEAR: msg("Number check: clear"),
  FLAGGED: msg("Do-not-call match"),
  ERROR: msg("Number check failed"),
};

interface FormOptions {
  channels: Option[];
  campaigns: Option[];
  canManageDnc: boolean;
}

interface Props {
  slug: string;
  myId: string;
  people: Option[];
  timeZone: string;
  canExport: boolean;
  canExportPii: boolean;
}

type Tab = "board" | "dnc";

export function LeadsPage(props: Props) {
  const t = useT();
  const { slug } = props;
  const options = useQuery({
    queryKey: keys.ops(slug, "leads", "options"),
    queryFn: () => api<FormOptions>(`/api/w/${slug}/leads/options`),
  });
  const [tab, setTab] = useState<Tab>("board");
  const [creating, setCreating] = useState(false);
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const openId = params.get("lead");
  const setOpenId = (id: string | null) => router.replace(id ? `${pathname}?lead=${id}` : pathname, { scroll: false });

  return (
    <div className="mx-auto flex max-w-[96rem] flex-col gap-4 p-4 md:p-6">
      <PageHeader title={t("Leads")}>
        {props.canExport ? (
          <Button variant="outline" size="sm" asChild>
            <a href={`/api/w/${slug}/leads/export`} download>
              <DownloadIcon /> {t("Export CSV")}
            </a>
          </Button>
        ) : null}
        {props.canExport && props.canExportPii ? (
          <ConfirmButton
            label={
              <>
                <DownloadIcon /> {t("Export with personal details")}
              </>
            }
            title={t("Export personal details?")}
            description={t(
              "The file holds phone numbers, birth dates and addresses in plain text. The export is recorded in the audit log.",
            )}
            confirmLabel={t("Export")}
            onConfirm={() => {
              // A file download from the API, not a page navigation.
              const a = document.createElement("a");
              a.href = `/api/w/${slug}/leads/export?pii=1`;
              a.download = "";
              a.click();
            }}
          />
        ) : null}
        <Button size="sm" onClick={() => setCreating(true)} disabled={!options.data}>
          <PlusIcon /> {t("New lead")}
        </Button>
      </PageHeader>
      {options.data?.canManageDnc ? (
        <Tabs
          value={tab}
          onChange={setTab}
          label={t("Lead sections")}
          tabs={[
            { value: "board", label: t("Board") },
            { value: "dnc", label: t("Do-not-call list") },
          ]}
        />
      ) : null}
      {tab === "board" ? (
        <Board {...props} campaigns={options.data?.campaigns ?? []} onOpen={setOpenId} />
      ) : (
        <DncList slug={slug} />
      )}
      {creating && options.data ? (
        <NewLead {...props} options={options.data} onClose={() => setCreating(false)} onCreated={(id) => setOpenId(id)} />
      ) : null}
      {openId ? (
        <LeadDialog {...props} id={openId} campaigns={options.data?.campaigns ?? []} onClose={() => setOpenId(null)} />
      ) : null}
    </div>
  );
}

function Board({ slug, people, campaigns, onOpen }: Props & { campaigns: Option[]; onOpen: (id: string) => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSearch(q.trim()), 300);
    return () => clearTimeout(id);
  }, [q]);
  const filter = new URLSearchParams({ q: search, campaignId, assigneeId, ...(all ? { all: "1" } : {}) }).toString();
  const leads = useQuery({
    queryKey: keys.ops(slug, "leads", "list", filter),
    queryFn: () => api<LeadDTO[]>(`/api/w/${slug}/leads?${filter}`),
  });
  const byStage = (s: LeadStage) => (leads.data ?? []).filter((l) => l.stage === s);
  return (
    <section aria-label={t("Lead board")} className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1">
          <Label htmlFor="lead-search">{t("Search")}</Label>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute start-2 top-2.5 size-4 text-muted-foreground" aria-hidden />
            <Input
              id="lead-search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={t("Name, phone or L-1001")}
              className="w-64 ps-8"
            />
          </div>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="lead-campaign">{t("Campaign")}</Label>
          <NativeSelect id="lead-campaign" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
            <option value="">{t("All campaigns")}</option>
            {campaigns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1">
          <Label htmlFor="lead-assignee">{t("Assignee")}</Label>
          <NativeSelect id="lead-assignee" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
            <option value="">{t("Anyone")}</option>
            <option value="none">{t("Unassigned")}</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          {t("Include leads closed over 30 days ago")}
        </label>
      </div>
      <div className="grid grid-flow-col auto-cols-[minmax(12.5rem,1fr)] gap-3 overflow-x-auto pb-2">
        {STAGES.map((stage) => {
          const list = byStage(stage);
          return (
            <section
              key={stage}
              aria-labelledby={`stage-${stage}`}
              className="flex min-h-40 flex-col gap-2 rounded-md bg-muted/40 p-2"
            >
              <h3 id={`stage-${stage}`} className="flex items-center justify-between px-1 text-sm font-semibold">
                {t(STAGE_LABEL[stage])}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">{list.length}</span>
              </h3>
              <ul className="grid gap-2">
                {list.map((l) => (
                  <li key={l.id}>
                    <LeadCardButton lead={l} onOpen={() => onOpen(l.id)} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      {leads.data && leads.data.length === 0 ? <Empty>{t("No leads match.")}</Empty> : null}
    </section>
  );
}

function CheckBadge({ status }: { status: LeadDTO["numberCheck"]["status"] }) {
  const t = useT();
  if (status === "CLEAR") return null;
  return (
    <Badge variant={status === "FLAGGED" ? "destructive" : "outline"} className="gap-1">
      {status === "FLAGGED" ? (
        <PhoneOffIcon className="size-3" aria-hidden />
      ) : status === "ERROR" ? (
        <AlertTriangleIcon className="size-3" aria-hidden />
      ) : null}
      {t(CHECK_LABEL[status])}
    </Badge>
  );
}

function LeadCardButton({ lead, onOpen }: { lead: LeadDTO; onOpen: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onOpen}
      data-testid="lead-card"
      className={cn(
        "grid w-full gap-1 rounded-md border border-s-4 bg-background p-2 text-start text-sm shadow-xs hover:bg-accent",
        STAGE_TONE[lead.stage],
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="font-medium">{lead.customerName}</span>
        <span className="text-xs text-muted-foreground">{lead.ref}</span>
      </span>
      <span className="text-xs text-muted-foreground">
        {lead.phone}
        {lead.campaignName ? ` · ${lead.campaignName}` : ""}
      </span>
      <span className="text-xs">{lead.assigneeName ?? t("Unassigned")}</span>
      <span className="flex flex-wrap gap-1">
        <CheckBadge status={lead.numberCheck.status} />
        {lead.duplicateOf ? (
          <Badge variant="outline" className="gap-1">
            <CopyIcon className="size-3" aria-hidden />
            {t("Duplicate of {ref}", { ref: lead.duplicateOf.ref })}
          </Badge>
        ) : null}
      </span>
    </button>
  );
}

function PeopleSelect({
  id,
  people,
  value,
  onChange,
  allowNone,
}: {
  id: string;
  people: Option[];
  value: string;
  onChange: (v: string) => void;
  allowNone?: boolean;
}) {
  const t = useT();
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      {allowNone ? <option value="">{t("Unassigned")}</option> : null}
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </NativeSelect>
  );
}

function NewLead({
  slug,
  myId,
  people,
  options,
  onClose,
  onCreated,
}: Props & { options: FormOptions; onClose: () => void; onCreated: (id: string) => void }) {
  const t = useT();
  const qc = useQueryClient();
  const [form, setForm] = useState({
    customerName: "",
    phone: "",
    dob: "",
    address: "",
    notes: "",
    conversationId: options.channels[0]?.id ?? "",
    campaignId: "",
    assigneeId: myId,
  });
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const create = useMutation({
    mutationFn: (allowDuplicate: boolean) =>
      api<LeadDTO>(`/api/w/${slug}/leads`, {
        method: "POST",
        body: {
          ...form,
          campaignId: form.campaignId || null,
          dob: form.dob || null,
          address: form.address || null,
          allowDuplicate,
        },
      }),
    onSuccess: (lead) => {
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "leads") });
      toast.success(t("Lead {ref} created.", { ref: lead.ref }));
      onClose();
      onCreated(lead.id);
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status === 409) setDuplicate(e.message);
      else toast.error((e as Error).message);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("New lead")}</DialogTitle>
          <DialogDescription>{t("Phone, date of birth and address are encrypted and shown masked.")}</DialogDescription>
        </DialogHeader>
        {options.channels.length === 0 ? (
          <p className="text-sm">{t("Join a channel first: lead updates are posted in one.")}</p>
        ) : (
          <form
            id="new-lead"
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate(false);
            }}
          >
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="nl-name">{t("Customer name")}</Label>
              <Input
                id="nl-name"
                value={form.customerName}
                onChange={set("customerName")}
                required
                maxLength={120}
                autoComplete="off"
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="nl-phone">{t("Phone")}</Label>
              <Input id="nl-phone" type="tel" value={form.phone} onChange={set("phone")} required autoComplete="off" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="nl-dob">{t("Date of birth")}</Label>
              <Input id="nl-dob" type="date" value={form.dob} onChange={set("dob")} autoComplete="off" />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="nl-address">{t("Address")}</Label>
              <Input id="nl-address" value={form.address} onChange={set("address")} maxLength={300} autoComplete="off" />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="nl-channel">{t("Post updates in")}</Label>
              <NativeSelect id="nl-channel" value={form.conversationId} onChange={set("conversationId")} required>
                {options.channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="nl-campaign">{t("Campaign")}</Label>
              <NativeSelect id="nl-campaign" value={form.campaignId} onChange={set("campaignId")}>
                <option value="">{t("None")}</option>
                {options.campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="nl-assignee">{t("Assignee")}</Label>
              <PeopleSelect
                id="nl-assignee"
                people={people}
                value={form.assigneeId}
                onChange={(v) => setForm((f) => ({ ...f, assigneeId: v }))}
              />
            </div>
            <div className="grid gap-1 sm:col-span-2">
              <Label htmlFor="nl-notes">{t("Notes")}</Label>
              <textarea
                id="nl-notes"
                value={form.notes}
                onChange={set("notes")}
                maxLength={2000}
                rows={3}
                className="rounded-md border bg-background px-3 py-2 text-sm"
              />
            </div>
            {duplicate ? (
              <div
                role="alert"
                className="flex gap-2 rounded-md border border-amber-500/50 bg-amber-50 p-3 text-sm sm:col-span-2 dark:bg-amber-950/30"
              >
                <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
                <div className="grid gap-2">
                  <p>{duplicate}</p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => create.mutate(true)}
                    disabled={create.isPending}
                  >
                    {t("Save anyway as a duplicate")}
                  </Button>
                </div>
              </div>
            ) : null}
          </form>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button type="submit" form="new-lead" disabled={create.isPending || options.channels.length === 0}>
            {t("Create lead")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const EVENT_LABEL: Record<LeadEventDTO["kind"], string> = {
  CREATED: msg("Created"),
  STAGE: msg("Stage changed"),
  ASSIGNED: msg("Assignment"),
  EDITED: msg("Edited"),
  NUMBER_CHECK: msg("Number check"),
};

function LeadDialog({
  slug,
  id,
  people,
  timeZone,
  campaigns,
  onClose,
}: Props & { id: string; campaigns: Option[]; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const f = useZonedFormat(timeZone);
  const detail = useQuery({
    queryKey: keys.ops(slug, "leads", "detail", id),
    queryFn: () => api<{ lead: LeadDTO; events: LeadEventDTO[] }>(`/api/w/${slug}/leads/${id}`),
    retry: false,
  });
  const [revealed, setRevealed] = useState<{ phone: string; dob: string | null; address: string | null } | null>(null);
  const [stage, setStage] = useState<LeadStage | "">("");
  const [note, setNote] = useState("");
  const [editing, setEditing] = useState(false);
  const done = (lead?: LeadDTO) => {
    void qc.invalidateQueries({ queryKey: keys.ops(slug, "leads") });
    if (lead && !lead.canEdit) onClose();
  };
  const onError = (e: unknown) => toast.error((e as Error).message);
  const reveal = useMutation({
    mutationFn: () => api<typeof revealed>(`/api/w/${slug}/leads/${id}/reveal`, { method: "POST", body: {} }),
    onSuccess: setRevealed,
    onError,
  });
  const move = useMutation({
    mutationFn: () =>
      api<LeadDTO>(`/api/w/${slug}/leads/${id}/stage`, { method: "POST", body: { stage, note: note || undefined } }),
    onSuccess: (lead) => {
      setStage("");
      setNote("");
      toast.success(t("Moved to {stage}.", { stage: t(STAGE_LABEL[lead.stage]) }));
      done();
    },
    onError,
  });
  const assign = useMutation({
    mutationFn: (assigneeId: string) =>
      api<LeadDTO>(`/api/w/${slug}/leads/${id}/assign`, { method: "POST", body: { assigneeId: assigneeId || null } }),
    onSuccess: done,
    onError,
  });
  const check = useMutation({
    mutationFn: () => api<LeadDTO>(`/api/w/${slug}/leads/${id}/check`, { method: "POST", body: {} }),
    onSuccess: () => done(),
    onError,
  });

  const lead = detail.data?.lead;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        {detail.isError ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("Lead not found")}</DialogTitle>
              <DialogDescription>{t("It may have been reassigned to someone outside your teams.")}</DialogDescription>
            </DialogHeader>
          </>
        ) : !lead ? (
          <DialogHeader>
            <DialogTitle>{t("Loading…")}</DialogTitle>
          </DialogHeader>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>
                {lead.ref} · {lead.customerName}
              </DialogTitle>
              <DialogDescription>
                {t(STAGE_LABEL[lead.stage])}
                {lead.campaignName ? ` · ${lead.campaignName}` : ""} ·{" "}
                {t("Created by {name} on {date}", { name: lead.createdByName, date: f.dateTime(lead.createdAt) })}
              </DialogDescription>
            </DialogHeader>

            <section aria-label={t("Personal details")} className="grid gap-2 rounded-md border p-3 text-sm">
              <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1">
                <dt className="text-muted-foreground">{t("Phone")}</dt>
                <dd data-testid="lead-phone">{revealed?.phone ?? lead.phone}</dd>
                <dt className="text-muted-foreground">{t("Date of birth")}</dt>
                <dd>{revealed ? (revealed.dob ?? "—") : (lead.dob ?? "—")}</dd>
                <dt className="text-muted-foreground">{t("Address")}</dt>
                <dd>{revealed ? (revealed.address ?? "—") : (lead.address ?? "—")}</dd>
              </dl>
              {lead.canReveal ? (
                <div className="flex flex-wrap items-center gap-2">
                  {revealed ? (
                    <Button size="sm" variant="outline" onClick={() => setRevealed(null)}>
                      <EyeOffIcon /> {t("Hide")}
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => reveal.mutate()} disabled={reveal.isPending}>
                      <EyeIcon /> {t("Show personal details")}
                    </Button>
                  )}
                  <span className="text-xs text-muted-foreground">{t("Each view is recorded in the audit log.")}</span>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">{t("Your role sees these details masked.")}</p>
              )}
            </section>

            <section aria-label={t("Number check")} className="flex flex-wrap items-center gap-2 text-sm">
              {lead.numberCheck.status === "CLEAR" ? (
                <Badge className="gap-1 bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200">
                  <ShieldCheckIcon className="size-3" aria-hidden /> {t(CHECK_LABEL.CLEAR)}
                </Badge>
              ) : (
                <CheckBadge status={lead.numberCheck.status} />
              )}
              {lead.numberCheck.checkedAt ? (
                <span className="text-xs text-muted-foreground">
                  {t("Checked {date}", { date: f.dateTime(lead.numberCheck.checkedAt) })}
                  {lead.numberCheck.source ? ` · ${lead.numberCheck.source}` : ""}
                </span>
              ) : null}
              {lead.numberCheck.detail ? <span className="w-full text-xs">{lead.numberCheck.detail}</span> : null}
              <Button size="sm" variant="ghost" onClick={() => check.mutate()} disabled={check.isPending}>
                <RefreshCwIcon /> {t("Check again")}
              </Button>
            </section>

            {lead.duplicateOf ? (
              <p className="text-sm">
                {t("Same phone number as {ref}.", { ref: lead.duplicateOf.ref })}{" "}
                {lead.duplicateOf.id ? (
                  <Link className="underline" href={`?lead=${lead.duplicateOf.id}`} scroll={false}>
                    {t("Open it")}
                  </Link>
                ) : null}
              </p>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
              <div className="grid gap-1">
                <Label htmlFor="ld-assignee">{t("Assignee")}</Label>
                <PeopleSelect
                  id="ld-assignee"
                  people={people}
                  value={lead.assigneeId ?? ""}
                  onChange={(v) => assign.mutate(v)}
                  allowNone
                />
              </div>
              <form
                className="grid gap-1"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (stage) move.mutate();
                }}
              >
                <Label htmlFor="ld-stage">{t("Move to")}</Label>
                <div className="flex gap-2">
                  <NativeSelect id="ld-stage" value={stage} onChange={(e) => setStage(e.target.value as LeadStage)}>
                    <option value="">{t("Choose a stage")}</option>
                    {STAGES.filter((s) => s !== lead.stage).map((s) => (
                      <option key={s} value={s}>
                        {t(STAGE_LABEL[s])}
                      </option>
                    ))}
                  </NativeSelect>
                  <Button type="submit" disabled={!stage || move.isPending}>
                    {t("Move")}
                  </Button>
                </div>
                {stage ? (
                  <Input
                    aria-label={t("Note for the history (optional)")}
                    placeholder={t("Note (optional)")}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    maxLength={500}
                  />
                ) : null}
              </form>
            </div>

            {editing ? (
              <EditLead
                slug={slug}
                lead={lead}
                campaigns={campaigns}
                canEditPii={lead.canReveal}
                onDone={() => {
                  setEditing(false);
                  setRevealed(null);
                  done();
                }}
              />
            ) : (
              <div className="grid gap-1 text-sm">
                <p className="font-medium">{t("Notes")}</p>
                <p className="whitespace-pre-wrap text-muted-foreground">{lead.notes || t("No notes.")}</p>
                <div>
                  <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                    {t("Edit details")}
                  </Button>
                </div>
              </div>
            )}

            <section aria-labelledby="ld-history" className="grid gap-2">
              <h3 id="ld-history" className="text-sm font-semibold">
                {t("History")}
              </h3>
              <ol className="grid gap-1 text-sm">
                {detail.data?.events.map((e) => (
                  <li key={e.id} className="grid grid-cols-[9rem_1fr] gap-2 border-t pt-1">
                    <span className="text-xs text-muted-foreground">{f.dateTime(e.createdAt)}</span>
                    <span>
                      <span className="font-medium">{t(EVENT_LABEL[e.kind])}</span>
                      {e.fromStage && e.toStage ? ` · ${t(STAGE_LABEL[e.fromStage])} → ${t(STAGE_LABEL[e.toStage])}` : ""}
                      {e.actorName ? ` · ${e.actorName}` : ""}
                      {e.detail ? <span className="block text-muted-foreground">{e.detail}</span> : null}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
            <p className="text-xs text-muted-foreground">
              <Link className="underline" href={`/w/${slug}/c/${lead.conversationId}`}>
                {t("Updates are posted in #{channel}", { channel: lead.conversationName })}
              </Link>
            </p>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditLead({
  slug,
  lead,
  campaigns,
  canEditPii,
  onDone,
}: {
  slug: string;
  lead: LeadDTO;
  campaigns: Option[];
  canEditPii: boolean;
  onDone: () => void;
}) {
  const t = useT();
  const [name, setName] = useState(lead.customerName);
  const [notes, setNotes] = useState(lead.notes);
  const [campaignId, setCampaignId] = useState(lead.campaignId ?? "");
  const [phone, setPhone] = useState("");
  const [dob, setDob] = useState("");
  const [address, setAddress] = useState("");
  const save = useMutation({
    mutationFn: () =>
      api(`/api/w/${slug}/leads/${lead.id}`, {
        method: "PATCH",
        body: {
          customerName: name,
          notes,
          campaignId: campaignId || null,
          ...(phone ? { phone } : {}),
          ...(dob ? { dob } : {}),
          ...(address ? { address } : {}),
        },
      }),
    onSuccess: onDone,
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <form
      className="grid gap-3 rounded-md border p-3 sm:grid-cols-2"
      aria-label={t("Edit details")}
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <div className="grid gap-1">
        <Label htmlFor="el-name">{t("Customer name")}</Label>
        <Input id="el-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="el-campaign">{t("Campaign")}</Label>
        <NativeSelect id="el-campaign" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
          <option value="">{t("None")}</option>
          {campaigns.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </NativeSelect>
      </div>
      {canEditPii ? (
        <>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            {t("Leave personal details empty to keep them as they are.")}
          </p>
          <div className="grid gap-1">
            <Label htmlFor="el-phone">{t("New phone")}</Label>
            <Input id="el-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="el-dob">{t("New date of birth")}</Label>
            <Input id="el-dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} autoComplete="off" />
          </div>
          <div className="grid gap-1 sm:col-span-2">
            <Label htmlFor="el-address">{t("New address")}</Label>
            <Input
              id="el-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              maxLength={300}
              autoComplete="off"
            />
          </div>
        </>
      ) : null}
      <div className="grid gap-1 sm:col-span-2">
        <Label htmlFor="el-notes">{t("Notes")}</Label>
        <textarea
          id="el-notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          maxLength={2000}
          rows={3}
          className="rounded-md border bg-background px-3 py-2 text-sm"
        />
      </div>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={save.isPending}>
          {t("Save")}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t("Cancel")}
        </Button>
      </div>
    </form>
  );
}

interface DncRow {
  id: string;
  phone: string;
  reason: string;
  createdAt: string;
}

function DncList({ slug }: { slug: string }) {
  const t = useT();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: keys.ops(slug, "leads", "dnc"), queryFn: () => api<DncRow[]>(`/api/w/${slug}/leads/dnc`) });
  const [numbers, setNumbers] = useState("");
  const [reason, setReason] = useState("");
  const add = useMutation({
    mutationFn: () =>
      api<{ added: number; invalid: number; leadsFlagged: number }>(`/api/w/${slug}/leads/dnc`, {
        method: "POST",
        body: { numbers, reason },
      }),
    onSuccess: (r) => {
      setNumbers("");
      toast.success(
        t("Added {added}. Skipped {invalid} that were not phone numbers. {flagged} open leads flagged.", {
          added: r.added,
          invalid: r.invalid,
          flagged: r.leadsFlagged,
        }),
      );
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "leads") });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/w/${slug}/leads/dnc/${id}`, { method: "DELETE" }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.ops(slug, "leads", "dnc") }),
    onError: (e) => toast.error((e as Error).message),
  });
  return (
    <section aria-labelledby="dnc-title" className="grid gap-4 md:grid-cols-2">
      <form
        className="grid content-start gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <h3 id="dnc-title" className="font-semibold">
          {t("Do-not-call list")}
        </h3>
        <p className="text-sm text-muted-foreground">
          {t(
            "Leads with these numbers are flagged and cannot go to the closer. Only a keyed hash and the last four digits are stored.",
          )}
        </p>
        <div className="grid gap-1">
          <Label htmlFor="dnc-numbers">{t("Phone numbers (one per line)")}</Label>
          <textarea
            id="dnc-numbers"
            value={numbers}
            onChange={(e) => setNumbers(e.target.value)}
            rows={6}
            required
            className="rounded-md border bg-background px-3 py-2 font-mono text-sm"
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="dnc-reason">{t("Reason")}</Label>
          <Input id="dnc-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} />
        </div>
        <div>
          <Button type="submit" disabled={add.isPending}>
            {t("Add to the list")}
          </Button>
        </div>
      </form>
      <div className="grid content-start gap-2">
        <p className="text-sm text-muted-foreground">{t("{n} numbers on the list", { n: list.data?.length ?? 0 })}</p>
        <ul className="grid max-h-[28rem] gap-1 overflow-y-auto">
          {list.data?.map((r) => (
            <li key={r.id} className="flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
              <span className="font-mono">{r.phone}</span>
              <span className="min-w-0 flex-1 truncate text-muted-foreground">{r.reason}</span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={t("Remove {phone}", { phone: r.phone })}
                onClick={() => remove.mutate(r.id)}
              >
                <Trash2Icon />
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
