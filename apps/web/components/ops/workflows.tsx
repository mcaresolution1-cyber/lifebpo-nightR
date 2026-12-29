"use client";

import type { WorkflowField, WorkflowRequestDTO, WorkflowTemplateDTO } from "@teamhub/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CheckIcon,
  CircleIcon,
  ClipboardListIcon,
  ClockIcon,
  FilePlus2Icon,
  InboxIcon,
  ListChecksIcon,
  SendIcon,
  XIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { api } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { useT } from "@/lib/i18n/client";
import { msg } from "@/lib/i18n/core";
import { Empty, PageHeader, Tabs, useZonedFormat } from "./common";
import { Page } from "@/components/ui/page";
import { NightrrLoader } from "@/components/brand";

type View = "new" | "tasks" | "mine";
type Answer = string | number | boolean | null;

const STATUS_LABEL: Record<WorkflowRequestDTO["status"], string> = {
  PENDING: msg("In progress"),
  APPROVED: msg("Approved"),
  REJECTED: msg("Rejected"),
  CANCELLED: msg("Cancelled"),
};
const STATUS_VARIANT: Record<WorkflowRequestDTO["status"], "default" | "secondary" | "destructive" | "outline"> = {
  PENDING: "secondary",
  APPROVED: "default",
  REJECTED: "destructive",
  CANCELLED: "outline",
};
const ACTION_LABEL: Record<NonNullable<WorkflowRequestDTO["actions"]>[number]["kind"], string> = {
  SUBMITTED: msg("sent the request"),
  APPROVED: msg("approved"),
  REJECTED: msg("rejected"),
  COMMENTED: msg("commented"),
  CANCELLED: msg("cancelled the request"),
};

export function WorkflowsPage({ slug, timeZone, canManage }: { slug: string; timeZone: string; canManage: boolean }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get("request");
  const [view, setView] = useState<View>(openId ? "tasks" : "new");
  const open = (id: string | null) =>
    router.replace(id ? `${pathname}?request=${encodeURIComponent(id)}` : pathname, { scroll: false });

  const tasks = useQuery({
    queryKey: keys.ops(slug, "workflows", "tasks"),
    queryFn: () => api<WorkflowRequestDTO[]>(`/api/w/${slug}/workflows/requests?view=tasks`),
  });

  return (
    <Page>
      <PageHeader title={t("Workflows")} description={t("Ask for leave, equipment or approvals, and follow your requests.")} />
      <Tabs
        label={t("Workflows")}
        value={view}
        onChange={setView}
        tabs={[
          { value: "new", label: t("New request"), icon: FilePlus2Icon },
          {
            value: "tasks",
            label: tasks.data?.length ? `${t("My tasks")} (${tasks.data.length})` : t("My tasks"),
            icon: ListChecksIcon,
          },
          { value: "mine", label: t("My processes"), icon: ClipboardListIcon },
        ]}
      />
      {view === "new" ? (
        <NewRequest slug={slug} canManage={canManage} onSent={(r) => (setView("mine"), open(r.id))} />
      ) : view === "tasks" ? (
        <TaskLists slug={slug} timeZone={timeZone} pending={tasks.data} loading={tasks.isPending} onOpen={open} />
      ) : (
        <MyProcesses slug={slug} timeZone={timeZone} onOpen={open} />
      )}
      {openId ? <RequestDialog slug={slug} id={openId} timeZone={timeZone} onClose={() => open(null)} /> : null}
    </Page>
  );
}

function NewRequest({ slug, canManage, onSent }: { slug: string; canManage: boolean; onSent: (r: WorkflowRequestDTO) => void }) {
  const t = useT();
  const templates = useQuery({
    queryKey: keys.ops(slug, "workflows", "templates"),
    queryFn: () => api<WorkflowTemplateDTO[]>(`/api/w/${slug}/workflows`),
  });
  const [picked, setPicked] = useState<WorkflowTemplateDTO | null>(null);
  if (templates.isPending) return <NightrrLoader label={t("Loading")} className="py-16" />;
  if (!templates.data?.length)
    return (
      <Empty icon={ClipboardListIcon} description={t("An admin can add them under Admin → Workflows.")}>
        {t("No request forms yet")}
      </Empty>
    );
  if (picked)
    return <RequestForm slug={slug} canManage={canManage} template={picked} onBack={() => setPicked(null)} onSent={onSent} />;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {templates.data.map((tpl) => (
        <li key={tpl.id}>
          <button
            type="button"
            onClick={() => setPicked(tpl)}
            className="flex h-full w-full flex-col gap-1 rounded-md border p-4 text-start hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="font-semibold">{tpl.name}</span>
            {tpl.description ? <span className="text-sm text-muted-foreground">{tpl.description}</span> : null}
            <span className="mt-1 text-xs text-muted-foreground">
              {t("Approval")}: {tpl.steps.map((s) => s.label).join(" → ")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Where an admin fixes a step nobody can approve, from the server's message. */
function fixLink(slug: string, message: string): string | null {
  if (message.includes("Workflows → Approvers")) return `/w/${slug}/admin/workflows#approvers`;
  if (message.includes("Admin console → Teams")) return `/w/${slug}/admin/teams`;
  if (message.includes("Admin console → Members")) return `/w/${slug}/admin/members`;
  if (message.includes("Admin console → Workflows")) return `/w/${slug}/admin/workflows`;
  return null;
}

function RequestForm({
  slug,
  canManage,
  template,
  onBack,
  onSent,
}: {
  slug: string;
  canManage: boolean;
  template: WorkflowTemplateDTO;
  onBack: () => void;
  onSent: (r: WorkflowRequestDTO) => void;
}) {
  const t = useT();
  const qc = useQueryClient();
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const send = useMutation({
    mutationFn: () =>
      api<WorkflowRequestDTO>(`/api/w/${slug}/workflows/requests`, {
        method: "POST",
        body: { templateId: template.id, answers },
      }),
    onSuccess: (r) => {
      toast.success(t("Request sent."));
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "workflows") });
      onSent(r);
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const failure = send.error ? (send.error as Error).message : null;
  const fix = failure && canManage ? fixLink(slug, failure) : null;
  return (
    <form
      aria-label={template.name}
      className="grid gap-4 rounded-md border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        send.mutate();
      }}
    >
      <div>
        <h3 className="text-lg font-semibold">{template.name}</h3>
        {template.description ? <p className="text-sm text-muted-foreground">{template.description}</p> : null}
      </div>
      {template.fields.map((f) => (
        <FieldInput
          key={f.id}
          field={f}
          value={answers[f.id] ?? null}
          onChange={(v) => setAnswers((a) => ({ ...a, [f.id]: v }))}
        />
      ))}
      <p className="text-xs text-muted-foreground">
        {t("Approval")}: {template.steps.map((s) => s.label).join(" → ")}
      </p>
      {failure ? (
        <div role="alert" className="grid gap-1 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
          <p>{failure}</p>
          {fix ? (
            <Link href={fix} className="font-medium underline underline-offset-4">
              {t("Fix it now")}
            </Link>
          ) : null}
        </div>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={send.isPending}>
          <SendIcon /> {t("Send request")}
        </Button>
        <Button type="button" variant="ghost" onClick={onBack}>
          {t("Back")}
        </Button>
      </div>
    </form>
  );
}

function FieldInput({ field: f, value, onChange }: { field: WorkflowField; value: Answer; onChange: (v: Answer) => void }) {
  const t = useT();
  const id = `wf-${f.id}`;
  const label = (
    <Label htmlFor={id}>
      {f.label}
      {f.required ? <span aria-hidden> *</span> : null}
    </Label>
  );
  if (f.type === "checkbox")
    return (
      <label className="flex items-center gap-2 text-sm">
        <input
          id={id}
          type="checkbox"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
          required={f.required}
        />
        {f.label}
      </label>
    );
  return (
    <div className="grid gap-1">
      {label}
      {f.type === "textarea" ? (
        <textarea
          id={id}
          className="min-h-24 rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-ring"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          required={f.required}
          maxLength={4000}
        />
      ) : f.type === "select" ? (
        <NativeSelect
          id={id}
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || null)}
          required={f.required}
        >
          <option value="">{t("Choose…")}</option>
          {(f.options ?? []).map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </NativeSelect>
      ) : (
        <Input
          id={id}
          type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
          step={f.type === "number" ? "any" : undefined}
          value={value === null || typeof value === "boolean" ? "" : String(value)}
          onChange={(e) =>
            onChange(f.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value)
          }
          required={f.required}
          maxLength={f.type === "text" ? 300 : undefined}
        />
      )}
      {f.help ? <p className="text-xs text-muted-foreground">{f.help}</p> : null}
    </div>
  );
}

function TaskLists({
  slug,
  timeZone,
  pending,
  loading,
  onOpen,
}: {
  slug: string;
  timeZone: string;
  pending: WorkflowRequestDTO[] | undefined;
  loading: boolean;
  onOpen: (id: string) => void;
}) {
  const t = useT();
  const done = useQuery({
    queryKey: keys.ops(slug, "workflows", "done"),
    queryFn: () => api<WorkflowRequestDTO[]>(`/api/w/${slug}/workflows/requests?view=done`),
  });
  return (
    <div className="grid gap-6">
      <section aria-labelledby="wf-waiting" className="grid gap-2">
        <h3 id="wf-waiting" className="font-semibold">
          {t("Waiting for you")}
        </h3>
        {loading ? null : pending?.length ? (
          <RequestList items={pending} timeZone={timeZone} onOpen={onOpen} showRequester />
        ) : (
          <Empty icon={InboxIcon}>{t("Nothing is waiting for your approval.")}</Empty>
        )}
      </section>
      {done.data?.length ? (
        <section aria-labelledby="wf-done" className="grid gap-2">
          <h3 id="wf-done" className="font-semibold">
            {t("Recently decided by you")}
          </h3>
          <RequestList items={done.data} timeZone={timeZone} onOpen={onOpen} showRequester />
        </section>
      ) : null}
    </div>
  );
}

function MyProcesses({ slug, timeZone, onOpen }: { slug: string; timeZone: string; onOpen: (id: string) => void }) {
  const t = useT();
  const mine = useQuery({
    queryKey: keys.ops(slug, "workflows", "mine"),
    queryFn: () => api<WorkflowRequestDTO[]>(`/api/w/${slug}/workflows/requests?view=mine`),
  });
  if (mine.isPending) return <NightrrLoader label={t("Loading")} className="py-16" />;
  if (!mine.data?.length) return <Empty>{t("You have not sent any requests yet.")}</Empty>;
  return <RequestList items={mine.data} timeZone={timeZone} onOpen={onOpen} />;
}

function RequestList({
  items,
  timeZone,
  onOpen,
  showRequester,
}: {
  items: WorkflowRequestDTO[];
  timeZone: string;
  onOpen: (id: string) => void;
  showRequester?: boolean;
}) {
  const t = useT();
  const f = useZonedFormat(timeZone);
  return (
    <ul className="divide-y rounded-md border">
      {items.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onOpen(r.id)}
            className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-start hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="font-mono text-xs text-muted-foreground">{r.ref}</span>
            <span className="font-medium">{r.templateName}</span>
            {showRequester ? <span className="text-sm text-muted-foreground">{r.requesterName}</span> : null}
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{r.summary}</span>
            <Badge variant={STATUS_VARIANT[r.status]}>{t(STATUS_LABEL[r.status])}</Badge>
            <span className="text-xs text-muted-foreground">{f.dateTime(r.createdAt)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function formatAnswer(f: WorkflowField, v: Answer, yes: string, no: string) {
  if (v === null || v === "") return "—";
  if (f.type === "checkbox") return v ? yes : no;
  return String(v);
}

function RequestDialog({ slug, id, timeZone, onClose }: { slug: string; id: string; timeZone: string; onClose: () => void }) {
  const t = useT();
  const qc = useQueryClient();
  const f = useZonedFormat(timeZone);
  const [comment, setComment] = useState("");
  const req = useQuery({
    queryKey: keys.ops(slug, "workflows", "request", id),
    queryFn: () => api<WorkflowRequestDTO>(`/api/w/${slug}/workflows/requests/${id}`),
    retry: false,
  });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api<WorkflowRequestDTO>(`/api/w/${slug}/workflows/requests/${id}/${path}`, { method: "POST", body }),
    onSuccess: (r) => {
      setComment("");
      qc.setQueryData(keys.ops(slug, "workflows", "request", id), r);
      void qc.invalidateQueries({ queryKey: keys.ops(slug, "workflows") });
    },
    onError: (e) => toast.error((e as Error).message),
  });
  const r = req.data;
  const stepIcon = (s: WorkflowRequestDTO["steps"][number]["state"]) =>
    s === "done" ? (
      <CheckIcon className="size-4 text-emerald-600" aria-hidden />
    ) : s === "rejected" ? (
      <XIcon className="size-4 text-destructive" aria-hidden />
    ) : s === "current" ? (
      <ClockIcon className="size-4 text-amber-600" aria-hidden />
    ) : (
      <CircleIcon className="size-4 text-muted-foreground" aria-hidden />
    );
  const stepState: Record<WorkflowRequestDTO["steps"][number]["state"], string> = {
    done: t("Approved"),
    current: t("Waiting"),
    waiting: t("Not yet"),
    rejected: t("Rejected"),
    skipped: t("Not needed"),
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        {req.isError ? (
          <DialogHeader>
            <DialogTitle>{t("Request not found")}</DialogTitle>
            <DialogDescription>{t("It may have been removed, or it is not shared with you.")}</DialogDescription>
          </DialogHeader>
        ) : !r ? (
          <DialogHeader>
            <DialogTitle>{t("Loading…")}</DialogTitle>
          </DialogHeader>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-sm text-muted-foreground">{r.ref}</span> {r.templateName}
                <Badge variant={STATUS_VARIANT[r.status]}>{t(STATUS_LABEL[r.status])}</Badge>
              </DialogTitle>
              <DialogDescription>
                {t("From {name}", { name: r.requesterName })} · {f.dateTime(r.createdAt)}
              </DialogDescription>
            </DialogHeader>
            <dl className="grid gap-2 text-sm sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
              {r.fields.map((fl) => (
                <div key={fl.id} className="contents">
                  <dt className="text-muted-foreground">{fl.label}</dt>
                  <dd className="break-words whitespace-pre-wrap">
                    {formatAnswer(fl, r.answers[fl.id] ?? null, t("Yes"), t("No"))}
                  </dd>
                </div>
              ))}
            </dl>
            <section aria-label={t("Approval steps")}>
              <ol className="grid gap-1">
                {r.steps.map((s, i) => (
                  <li key={i} className="flex flex-wrap items-center gap-x-2 text-sm">
                    {stepIcon(s.state)}
                    <span>{s.label}</span>
                    <span className="text-xs text-muted-foreground">{stepState[s.state]}</span>
                    {s.note ? <span className="basis-full ps-6 text-xs text-muted-foreground">{s.note}</span> : null}
                  </li>
                ))}
              </ol>
            </section>
            {r.actions?.length ? (
              <section aria-label={t("History")} className="grid gap-2 border-t pt-3">
                {r.actions.map((a) => (
                  <div key={a.id} className="text-sm">
                    <span className="font-medium">{a.actorName}</span> {t(ACTION_LABEL[a.kind])}{" "}
                    <span className="text-xs text-muted-foreground">{f.dateTime(a.createdAt)}</span>
                    {a.comment ? <p className="mt-0.5 whitespace-pre-wrap text-muted-foreground">{a.comment}</p> : null}
                  </div>
                ))}
              </section>
            ) : null}
            {r.status === "PENDING" ? (
              <div className="grid gap-1">
                <Label htmlFor="wf-comment">{t("Comment")}</Label>
                <textarea
                  id="wf-comment"
                  className="min-h-16 rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs focus-visible:outline-2 focus-visible:outline-ring"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  maxLength={2000}
                  placeholder={r.canDecide ? t("Needed when rejecting") : undefined}
                />
              </div>
            ) : null}
            <DialogFooter className="flex-wrap gap-2">
              {r.status === "PENDING" && comment.trim() ? (
                <Button
                  variant="outline"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ path: "comment", body: { comment } })}
                >
                  {t("Add comment")}
                </Button>
              ) : null}
              {r.canCancel ? (
                <Button variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ path: "cancel" })}>
                  {t("Cancel request")}
                </Button>
              ) : null}
              {r.canDecide ? (
                <>
                  <Button
                    variant="destructive"
                    disabled={act.isPending}
                    onClick={() => act.mutate({ path: "decide", body: { decision: "reject", comment } })}
                  >
                    <XIcon /> {t("Reject")}
                  </Button>
                  <Button
                    disabled={act.isPending}
                    onClick={() => act.mutate({ path: "decide", body: { decision: "approve", comment } })}
                  >
                    <CheckIcon /> {t("Approve")}
                  </Button>
                </>
              ) : null}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
