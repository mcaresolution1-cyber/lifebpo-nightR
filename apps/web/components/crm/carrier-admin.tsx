"use client";

import { QUESTION_KIND_LABEL, QUESTION_KINDS, type QuestionKind } from "@teamhub/core/crm-form";
import type { CarrierDTO, QuestionDTO } from "@teamhub/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, ListChecksIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmButton } from "@/components/ui/confirm-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { keys } from "@/lib/chat/keys";
import { crmApi } from "./crm-api";

/**
 * CRM Settings → Carriers: the Primary/Backup carrier list (companies and their products) and each product's
 * application questions. Admins only; the server checks every change.
 */
export function CarrierAdmin({ slug }: { slug: string }) {
  const qc = useQueryClient();
  const carriers = useQuery({
    queryKey: keys.crm(slug, "carriers", "all"),
    queryFn: () => crmApi<CarrierDTO[]>(`/api/w/${slug}/crm/carriers?all=1`),
  });
  const [open, setOpen] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.crm(slug, "carriers") });
  const call = async (path: string, method: string, body?: unknown, done?: string) => {
    try {
      await crmApi(`/api/w/${slug}/crm/${path}`, { method, body: body ?? {} });
      void refresh();
      if (done) toast.success(done);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save.");
      return false;
    }
  };
  const products = (carriers.data ?? []).flatMap((c) => c.plans.map((p) => ({ ...p, carrier: c.name })));

  return (
    <section className="grid gap-3" aria-labelledby="carriers-heading">
      <div className="flex items-center justify-between">
        <h2 id="carriers-heading" className="text-base font-semibold">
          Carriers
        </h2>
        <AddInline label="Add carrier" onAdd={(name) => call("carriers", "POST", { name })} />
      </div>
      <p className="text-sm text-muted-foreground">
        Each product appears in the closer&apos;s Primary carrier and Backup carrier lists, in this order, under the label shown.
        Its <strong>questions</strong> open in the application when it is chosen as the primary carrier; the backup never opens
        any. Switch a product off to hide it from both lists; leads already saved keep their carriers.
      </p>
      {carriers.data?.map((c) => (
        <div key={c.id} className="rounded-lg border p-3" data-testid={`carrier-${c.name}`}>
          <div className="flex flex-wrap items-center gap-3">
            <Rename
              value={c.name}
              label={`Rename ${c.name}`}
              onSave={(name) => call(`carriers/${c.id}`, "PATCH", { name, active: c.active })}
            >
              <span className="font-medium">{c.name}</span>
            </Rename>
            <label className="flex items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={c.active}
                onChange={(e) => call(`carriers/${c.id}`, "PATCH", { name: c.name, active: e.target.checked })}
              />
              Active
            </label>
            <span className="ms-auto flex items-center gap-2">
              <AddInline
                label="Add product"
                withType
                onAdd={(name, planType) => call("plans", "POST", { carrierId: c.id, name, planType })}
              />
              <ConfirmButton
                label={<Trash2Icon />}
                ariaLabel={`Remove ${c.name}`}
                title={`Remove ${c.name}?`}
                description="Removes the carrier, its products and their questions. Carriers used on any application cannot be removed; switch them off instead."
                confirmLabel="Remove carrier"
                destructive
                onConfirm={async () => void (await call(`carriers/${c.id}`, "DELETE", {}, "Carrier removed"))}
              />
            </span>
          </div>
          <ul className="mt-2 grid gap-1 text-sm">
            {c.plans.map((p, i) => (
              <li key={p.id} className="rounded px-2 py-1 hover:bg-muted/40">
                <div className="flex flex-wrap items-center gap-2">
                  <Rename
                    value={p.name}
                    label={`Rename ${p.label}`}
                    onSave={(name) => call(`plans/${p.id}`, "PATCH", { name, planType: p.planType, active: p.active })}
                  >
                    <span className={p.active ? "" : "text-muted-foreground line-through"}>{p.label}</span>
                  </Rename>
                  {p.planType ? <span className="text-xs text-muted-foreground">{p.planType}</span> : null}
                  <span className="ms-auto flex items-center gap-1">
                    <Button
                      size="sm"
                      variant={open === p.id ? "secondary" : "outline"}
                      aria-expanded={open === p.id}
                      onClick={() => setOpen(open === p.id ? null : p.id)}
                    >
                      <ListChecksIcon /> Questions ({p.questionCount})
                    </Button>
                    <IconButton
                      label={`Move ${p.label} up`}
                      disabled={i === 0}
                      onClick={() => call(`plans/${p.id}`, "PATCH", { move: "up" })}
                    >
                      <ArrowUpIcon />
                    </IconButton>
                    <IconButton
                      label={`Move ${p.label} down`}
                      disabled={i === c.plans.length - 1}
                      onClick={() => call(`plans/${p.id}`, "PATCH", { move: "down" })}
                    >
                      <ArrowDownIcon />
                    </IconButton>
                    <label className="flex items-center gap-1.5 px-1 text-xs">
                      <input
                        type="checkbox"
                        checked={p.active}
                        onChange={(e) => call(`plans/${p.id}`, "PATCH", { name: p.name, active: e.target.checked })}
                      />
                      Active
                    </label>
                    <ConfirmButton
                      label={<Trash2Icon />}
                      ariaLabel={`Remove ${p.label}`}
                      title={`Remove ${p.label}?`}
                      description="Removes the product and its questions. A product used on any application cannot be removed; switch it off instead."
                      confirmLabel="Remove product"
                      destructive
                      onConfirm={async () => void (await call(`plans/${p.id}`, "DELETE", {}, "Product removed"))}
                    />
                  </span>
                </div>
                {open === p.id ? (
                  <QuestionEditor
                    slug={slug}
                    planId={p.id}
                    label={p.label}
                    others={products.filter((x) => x.id !== p.id && x.questionCount > 0)}
                    onChanged={refresh}
                  />
                ) : null}
              </li>
            ))}
            {!c.plans.length ? <li className="text-xs text-muted-foreground">No products yet.</li> : null}
          </ul>
        </div>
      ))}
    </section>
  );
}

function QuestionEditor({
  slug,
  planId,
  label,
  others,
  onChanged,
}: {
  slug: string;
  planId: string;
  label: string;
  others: { id: string; label: string; questionCount: number }[];
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const key = keys.crm(slug, "questions", planId);
  const questions = useQuery({
    queryKey: key,
    queryFn: () => crmApi<QuestionDTO[]>(`/api/w/${slug}/crm/plans/${planId}/questions`),
  });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [copyFrom, setCopyFrom] = useState("");
  const run = async (path: string, method: string, body: unknown, done?: string) => {
    try {
      await crmApi(`/api/w/${slug}/crm/${path}`, { method, body });
      await qc.invalidateQueries({ queryKey: key });
      onChanged();
      if (done) toast.success(done);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save.");
      return false;
    }
  };
  const list = questions.data ?? [];

  return (
    <div className="mt-2 mb-3 grid gap-3 rounded-md border bg-muted/20 p-3" data-testid="question-editor">
      <p className="text-xs text-muted-foreground">
        Application questions for <strong>{label}</strong>. Closers answer them in section 6 when this is the primary carrier;
        required questions must be answered before submitting. Answers are stored encrypted.
      </p>
      {questions.isLoading ? <p className="text-xs text-muted-foreground">Loading…</p> : null}
      {!questions.isLoading && !list.length ? <p className="text-sm text-muted-foreground">No questions yet.</p> : null}
      <ol className="grid gap-2">
        {list.map((q, i) =>
          editing === q.id ? (
            <li key={q.id}>
              <QuestionForm
                initial={q}
                onCancel={() => setEditing(null)}
                onSave={async (body) => {
                  if (await run(`questions/${q.id}`, "PATCH", body, "Question saved")) setEditing(null);
                }}
              />
            </li>
          ) : (
            <li key={q.id} className="flex items-start gap-2 rounded border bg-background p-2 text-sm" data-testid="question-row">
              <span className="w-5 shrink-0 text-muted-foreground tabular-nums">{i + 1}.</span>
              <div className="grid min-w-0 flex-1 gap-0.5">
                <span className="font-medium break-words">
                  {q.label}
                  {q.required ? <span className="text-destructive"> *</span> : null}
                </span>
                <span className="text-xs text-muted-foreground">
                  {QUESTION_KIND_LABEL[q.kind]}
                  {q.kind === "CHOICE" ? `: ${q.options.join(" · ")}` : ""}
                  {q.required ? "" : " · Optional"}
                  {q.help ? ` · ${q.help}` : ""}
                </span>
              </div>
              <IconButton
                label={`Move question ${i + 1} up`}
                disabled={i === 0}
                onClick={() => run(`questions/${q.id}`, "PATCH", { move: "up" })}
              >
                <ArrowUpIcon />
              </IconButton>
              <IconButton
                label={`Move question ${i + 1} down`}
                disabled={i === list.length - 1}
                onClick={() => run(`questions/${q.id}`, "PATCH", { move: "down" })}
              >
                <ArrowDownIcon />
              </IconButton>
              <IconButton label={`Edit question ${i + 1}`} onClick={() => setEditing(q.id)}>
                <PencilIcon />
              </IconButton>
              <ConfirmButton
                label={<Trash2Icon />}
                ariaLabel={`Remove question ${i + 1}`}
                title="Remove this question?"
                description="New applications will not ask it. Applications that already answered it keep the answer, marked as a removed question."
                confirmLabel="Remove question"
                destructive
                onConfirm={async () => void (await run(`questions/${q.id}`, "DELETE", {}, "Question removed"))}
              />
            </li>
          ),
        )}
      </ol>
      {editing === "new" ? (
        <QuestionForm
          onCancel={() => setEditing(null)}
          onSave={async (body) => {
            if (await run(`plans/${planId}/questions`, "POST", body, "Question added")) setEditing(null);
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setEditing("new")}>
            <PlusIcon /> Add question
          </Button>
          {others.length ? (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={async (e) => {
                e.preventDefault();
                if (copyFrom && (await run(`plans/${planId}/questions`, "POST", { copyFrom }, "Questions copied")))
                  setCopyFrom("");
              }}
            >
              <NativeSelect
                aria-label="Copy questions from"
                className="h-8 w-72"
                value={copyFrom}
                onChange={(e) => setCopyFrom(e.target.value)}
              >
                <option value="">Copy questions from…</option>
                {others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label} ({o.questionCount})
                  </option>
                ))}
              </NativeSelect>
              <Button size="sm" variant="outline" type="submit" disabled={!copyFrom}>
                <CopyIcon /> Copy
              </Button>
            </form>
          ) : null}
        </div>
      )}
    </div>
  );
}

type QuestionBody = { label: string; help: string; kind: QuestionKind; options: string[]; required: boolean };

function QuestionForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: QuestionDTO;
  onSave: (body: QuestionBody) => Promise<void>;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? "");
  const [help, setHelp] = useState(initial?.help ?? "");
  const [kind, setKind] = useState<QuestionKind>(initial?.kind ?? "YES_NO");
  const [options, setOptions] = useState((initial?.options ?? []).join("\n"));
  const [required, setRequired] = useState(initial?.required ?? true);
  const [busy, setBusy] = useState(false);
  const id = initial?.id ?? "new";
  return (
    <form
      className="grid gap-3 rounded border bg-background p-3 sm:grid-cols-2"
      aria-label={initial ? "Edit question" : "New question"}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onSave({
          label,
          help,
          kind,
          required,
          options: options
            .split("\n")
            .map((o) => o.trim())
            .filter(Boolean),
        });
        setBusy(false);
      }}
    >
      <div className="grid gap-1.5 sm:col-span-2">
        <Label htmlFor={`q-label-${id}`}>Question</Label>
        <textarea
          id={`q-label-${id}`}
          required
          maxLength={300}
          rows={2}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          className="rounded-md border bg-background px-3 py-2 text-sm"
          placeholder="e.g. In the past 2 years, have you been hospitalized?"
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`q-kind-${id}`}>Answer type</Label>
        <NativeSelect id={`q-kind-${id}`} value={kind} onChange={(e) => setKind(e.target.value as QuestionKind)}>
          {QUESTION_KINDS.map((k) => (
            <option key={k} value={k}>
              {QUESTION_KIND_LABEL[k]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`q-help-${id}`}>Hint for the closer (optional)</Label>
        <Input id={`q-help-${id}`} maxLength={300} value={help} onChange={(e) => setHelp(e.target.value)} />
      </div>
      {kind === "CHOICE" ? (
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor={`q-options-${id}`}>Options (one per line)</Label>
          <textarea
            id={`q-options-${id}`}
            rows={4}
            value={options}
            onChange={(e) => setOptions(e.target.value)}
            className="rounded-md border bg-background px-3 py-2 text-sm"
          />
        </div>
      ) : null}
      <label className="flex items-center gap-2 text-sm sm:col-span-2">
        <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
        Required before submitting
      </label>
      <div className="flex gap-2 sm:col-span-2">
        <Button size="sm" type="submit" disabled={busy || !label.trim()}>
          {initial ? "Save question" : "Add question"}
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Button
      size="sm"
      variant="ghost"
      className="size-8 p-0"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** A name with a pencil button that turns it into an input. */
function Rename({
  value,
  label,
  onSave,
  children,
}: {
  value: string;
  label: string;
  onSave: (name: string) => Promise<boolean>;
  children: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(value);
  if (!editing)
    return (
      <span className="flex min-w-0 items-center gap-1">
        {children}
        <IconButton
          label={label}
          onClick={() => {
            setName(value);
            setEditing(true);
          }}
        >
          <PencilIcon className="size-3.5" />
        </IconButton>
      </span>
    );
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        if (name.trim() && (name.trim() === value || (await onSave(name.trim())))) setEditing(false);
      }}
    >
      <Input
        aria-label="New name"
        autoFocus
        maxLength={80}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="h-8 w-80"
      />
      <Button size="sm" type="submit">
        Save
      </Button>
      <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>
        Cancel
      </Button>
    </form>
  );
}

function AddInline({
  label,
  withType,
  onAdd,
}: {
  label: string;
  withType?: boolean;
  onAdd: (name: string, planType: string) => Promise<unknown>;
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
