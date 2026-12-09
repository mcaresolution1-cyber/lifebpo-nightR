"use client";

import { ClipboardCheckIcon } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import type { WorkflowField, WorkflowStep, WorkflowTemplateDTO } from "@teamhub/core";
import { ArrowDownIcon, ArrowUpIcon, PencilIcon, PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react";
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

interface Person {
  userId: string;
  name: string;
}

const FIELD_TYPE_LABEL: Record<WorkflowField["type"], string> = {
  text: "Short text",
  textarea: "Long text",
  number: "Number",
  date: "Date",
  select: "Choice",
  checkbox: "Tick box",
};

const ROLE_OPTIONS = [
  ["OWNER", "Owner"],
  ["ADMIN", "Admin or above"],
  ["HOD", "Head of Department or above"],
  ["MANAGER", "Manager or above"],
  ["TEAM_LEAD", "Team Lead or above"],
] as const;

type Draft = {
  id: string | null;
  name: string;
  description: string;
  active: boolean;
  fields: WorkflowField[];
  steps: WorkflowStep[];
};

const blank = (): Draft => ({
  id: null,
  name: "",
  description: "",
  active: true,
  fields: [{ id: "details", label: "Details", type: "textarea", required: true }],
  steps: [{ kind: "team_lead", teamKind: null }],
});

const fieldId = (label: string, taken: string[]) => {
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .replace(/^(\d)/, "f_$1")
      .slice(0, 30) || "field";
  let id = /^[a-z]/.test(base) ? base : `f_${base}`;
  for (let i = 2; taken.includes(id); i++) id = `${base}_${i}`;
  return id;
};

export function WorkflowsAdmin({
  slug,
  templates,
  people,
}: {
  slug: string;
  templates: WorkflowTemplateDTO[];
  people: Person[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const addStarters = async () => {
    try {
      const { added } = await api<{ added: number }>(`/api/w/${slug}/admin/workflows/starter`, { method: "POST" });
      toast.success(added ? `Added ${added} starter workflows.` : "The starter workflows are already here.");
      router.refresh();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setDraft(blank())}>
          <PlusIcon /> New workflow
        </Button>
        <Button variant="outline" onClick={addStarters}>
          <SparklesIcon /> Add starter workflows
        </Button>
      </div>
      {draft ? (
        <Editor
          slug={slug}
          draft={draft}
          people={people}
          onClose={() => setDraft(null)}
          onSaved={() => {
            setDraft(null);
            router.refresh();
          }}
        />
      ) : null}
      {templates.length === 0 ? (
        <EmptyState
          icon={ClipboardCheckIcon}
          title="No workflows yet"
          description="Start with the starter set (leave, IT support, expense claim, hiring request) and adjust them."
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {templates.map((t) => (
            <Card key={t.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    {t.name}
                    {!t.active ? <Badge variant="outline">Off</Badge> : null}
                  </CardTitle>
                  {t.description ? <p className="mt-1 text-sm text-muted-foreground">{t.description}</p> : null}
                </div>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Edit ${t.name}`}
                  onClick={() =>
                    setDraft({
                      id: t.id,
                      name: t.name,
                      description: t.description,
                      active: t.active,
                      fields: t.fields,
                      steps: t.steps, // The server ignores the display labels.
                    })
                  }
                >
                  <PencilIcon />
                </Button>
              </CardHeader>
              <CardContent className="grid gap-1 text-sm">
                <p>
                  <span className="text-muted-foreground">Fields:</span> {t.fields.map((f) => f.label).join(", ")}
                </p>
                <p>
                  <span className="text-muted-foreground">Approval:</span> {t.steps.map((s) => s.label).join(" → ")}
                </p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function Editor({
  slug,
  draft: initial,
  people,
  onClose,
  onSaved,
}: {
  slug: string;
  draft: Draft;
  people: Person[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [saving, setSaving] = useState(false);
  const setField = (i: number, patch: Partial<WorkflowField>) =>
    setD((x) => ({ ...x, fields: x.fields.map((f, j) => (j === i ? ({ ...f, ...patch } as WorkflowField) : f)) }));
  const setStep = (i: number, step: WorkflowStep) => setD((x) => ({ ...x, steps: x.steps.map((s, j) => (j === i ? step : s)) }));
  const move = <T,>(list: T[], i: number, by: number) => {
    const next = [...list];
    const [item] = next.splice(i, 1);
    next.splice(i + by, 0, item!);
    return next;
  };
  const save = async () => {
    setSaving(true);
    try {
      const body = { name: d.name, description: d.description, active: d.active, fields: d.fields, steps: d.steps };
      await api(`/api/w/${slug}/admin/workflows${d.id ? `/${d.id}` : ""}`, { method: d.id ? "PATCH" : "POST", body });
      toast.success("Workflow saved.");
      onSaved();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      aria-label={d.id ? `Edit ${initial.name}` : "New workflow"}
      className="grid gap-4 rounded-md border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1">
          <Label htmlFor="wf-name">Name</Label>
          <Input id="wf-name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} required maxLength={80} />
        </div>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} />
          People can send this request
        </label>
        <div className="grid gap-1 sm:col-span-2">
          <Label htmlFor="wf-desc">Description</Label>
          <Input
            id="wf-desc"
            value={d.description}
            onChange={(e) => setD({ ...d, description: e.target.value })}
            maxLength={500}
          />
        </div>
      </div>

      <fieldset className="grid gap-2">
        <legend className="mb-1 font-semibold">Form fields</legend>
        {d.fields.map((f, i) => (
          <div key={i} className="grid gap-2 rounded-md bg-muted/40 p-2 sm:grid-cols-[1fr_10rem_auto_auto]">
            <Input
              aria-label={`Field ${i + 1} label`}
              value={f.label}
              onChange={(e) => setField(i, { label: e.target.value })}
              onBlur={() => {
                if (!d.id || !initial.fields.some((x) => x.id === f.id))
                  setField(i, {
                    id: fieldId(
                      f.label,
                      d.fields.filter((_, j) => j !== i).map((x) => x.id),
                    ),
                  });
              }}
              placeholder="Label"
              required
            />
            <NativeSelect
              aria-label={`Field ${i + 1} type`}
              value={f.type}
              onChange={(e) => setField(i, { type: e.target.value as WorkflowField["type"] })}
            >
              {Object.entries(FIELD_TYPE_LABEL).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NativeSelect>
            <label className="flex items-center gap-1 text-sm">
              <input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} />
              Required
            </label>
            <div className="flex gap-1">
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Move field ${i + 1} up`}
                disabled={i === 0}
                onClick={() => setD({ ...d, fields: move(d.fields, i, -1) })}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Move field ${i + 1} down`}
                disabled={i === d.fields.length - 1}
                onClick={() => setD({ ...d, fields: move(d.fields, i, 1) })}
              >
                <ArrowDownIcon />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={`Remove field ${i + 1}`}
                onClick={() => setD({ ...d, fields: d.fields.filter((_, j) => j !== i) })}
              >
                <Trash2Icon />
              </Button>
            </div>
            {f.type === "select" ? (
              <Input
                className="sm:col-span-4"
                aria-label={`Field ${i + 1} options`}
                placeholder="Options, separated by commas"
                value={(f.options ?? []).join(", ")}
                onChange={(e) =>
                  setField(i, {
                    options: e.target.value
                      .split(",")
                      .map((o) => o.trimStart())
                      .filter((o, j, all) => o || j === all.length - 1),
                  })
                }
                onBlur={() => setField(i, { options: (f.options ?? []).map((o) => o.trim()).filter(Boolean) })}
              />
            ) : null}
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              setD({
                ...d,
                fields: [
                  ...d.fields,
                  {
                    id: fieldId(
                      `field ${d.fields.length + 1}`,
                      d.fields.map((f) => f.id),
                    ),
                    label: "",
                    type: "text",
                    required: false,
                  },
                ],
              })
            }
          >
            <PlusIcon /> Add field
          </Button>
        </div>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="mb-1 font-semibold">Approval steps (in order)</legend>
        {d.steps.map((s, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 rounded-md bg-muted/40 p-2">
            <span className="w-6 text-sm text-muted-foreground tabular-nums">{i + 1}.</span>
            <NativeSelect
              aria-label={`Step ${i + 1} approver`}
              className="w-56"
              value={s.kind}
              onChange={(e) => {
                const kind = e.target.value as WorkflowStep["kind"];
                setStep(
                  i,
                  kind === "person"
                    ? { kind, userId: people[0]?.userId ?? "", name: s.name }
                    : kind === "role"
                      ? { kind, role: "ADMIN", name: s.name }
                      : { kind, teamKind: null, name: s.name },
                );
              }}
            >
              <option value="team_lead">Requester&apos;s team lead</option>
              <option value="role">Anyone with a role</option>
              <option value="person">A specific person</option>
            </NativeSelect>
            {s.kind === "person" ? (
              <NativeSelect
                aria-label={`Step ${i + 1} person`}
                className="w-56"
                value={s.userId}
                onChange={(e) => setStep(i, { ...s, userId: e.target.value })}
              >
                {people.map((p) => (
                  <option key={p.userId} value={p.userId}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            ) : s.kind === "role" ? (
              <NativeSelect
                aria-label={`Step ${i + 1} role`}
                className="w-64"
                value={s.role}
                onChange={(e) => setStep(i, { ...s, role: e.target.value as typeof s.role })}
              >
                {ROLE_OPTIONS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <NativeSelect
                aria-label={`Step ${i + 1} team`}
                className="w-56"
                value={s.teamKind ?? ""}
                onChange={(e) => setStep(i, { ...s, teamKind: (e.target.value || null) as typeof s.teamKind })}
              >
                <option value="">Any of their teams</option>
                <option value="DEPARTMENT">Their department</option>
                <option value="CAMPAIGN">Their campaign</option>
                <option value="LOCATION">Their site</option>
              </NativeSelect>
            )}
            <Input
              aria-label={`Step ${i + 1} name (optional)`}
              placeholder="Name shown, e.g. HR"
              className="w-44"
              value={s.name ?? ""}
              onChange={(e) => setStep(i, { ...s, name: e.target.value || undefined })}
              maxLength={60}
            />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove step ${i + 1}`}
              disabled={d.steps.length === 1}
              onClick={() => setD({ ...d, steps: d.steps.filter((_, j) => j !== i) })}
            >
              <Trash2Icon />
            </Button>
          </div>
        ))}
        <div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={d.steps.length >= 8}
            onClick={() => setD({ ...d, steps: [...d.steps, { kind: "role", role: "ADMIN" }] })}
          >
            <PlusIcon /> Add step
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Each step needs one approval. Nobody approves their own request. Changes apply to new requests only.
        </p>
      </fieldset>

      <div className="flex gap-2">
        <Button type="submit" disabled={saving}>
          Save workflow
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
