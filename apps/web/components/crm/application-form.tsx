"use client";

import {
  ageOn,
  answerMax,
  answerProblem,
  type CarrierQuestion,
  type LeadForm,
  missingForSubmit,
  parseDate,
  SECTION_TITLES,
  type SecretField,
  validRouting,
  validSsn,
} from "@teamhub/core/crm-form";
import type { LeadDetailDTO, Masks, SaveResult, SecretOk } from "@teamhub/core/crm-types";
import type { CarrierDTO } from "@teamhub/core";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  CopyIcon,
  EyeIcon,
  ImageUpIcon,
  Loader2Icon,
  PhoneCallIcon,
  PlusIcon,
  TrashIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/select";
import { ApiError } from "@/lib/chat/api-client";
import { keys } from "@/lib/chat/keys";
import { cn } from "@/lib/utils";
import { crmApi } from "./crm-api";
import { maskDate, maskDigits, maskMoney, maskPhone, maskSsn, maskZip } from "./format";

const AUTOSAVE_MS = 2500;
const PLAN_TYPES = ["Level", "Graded", "Modified", "Guaranteed issue"];
const RELATIONSHIPS = ["Spouse", "Child", "Parent", "Sibling", "Grandchild", "Friend", "Other"];
const US_STATES =
  "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(
    " ",
  );

type Typed = Partial<Record<SecretField, string>>;

const fieldId = (path: string) => `f-${path.replace(/\./g, "-")}`;

/** The one-page closer application: eight sections, autosaved to the server as the agent types. */
export function ApplicationForm({ slug, id }: { slug: string; id: string }) {
  const lead = useQuery({
    queryKey: keys.crm(slug, "lead", id, "edit"),
    queryFn: () => crmApi<LeadDetailDTO>(`/api/w/${slug}/crm/leads/${encodeURIComponent(id)}`),
    // The editor keeps its own copy once loaded: refetches would fight the agent's typing.
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  if (lead.isLoading) return <p className="p-6 text-sm text-muted-foreground">Loading the application…</p>;
  if (lead.error || !lead.data) return <p className="p-6 text-sm text-destructive">{lead.error?.message ?? "Not found."}</p>;
  const d = lead.data;
  if (!d.rights.edit || !d.form || !d.masks || !d.secretOk) {
    return (
      <div className="p-6 text-sm">
        <p>
          Application <span className="font-mono">{d.id}</span> is locked while it is reviewed.
        </p>
        <Link className="text-emerald-700 underline" href={`/w/${slug}/crm/mine`}>
          Back to My Leads
        </Link>
      </div>
    );
  }
  return <Editor slug={slug} initial={d} />;
}

function Editor({ slug, initial }: { slug: string; initial: LeadDetailDTO }) {
  const router = useRouter();
  const id = initial.id;
  const [form, setForm] = useState<LeadForm>(initial.form!);
  // Answers to the primary carrier's application questions, by question id.
  const [answers, setAnswers] = useState<Record<string, string>>(initial.answers ?? {});
  const [typed, setTyped] = useState<Typed>({});
  const [revealed, setRevealed] = useState<Typed>({});
  const [masks, setMasks] = useState<Masks>(initial.masks!);
  const [secretOk, setSecretOk] = useState<SecretOk>(initial.secretOk!);
  const [serverAge, setServerAge] = useState<number | null>(initial.age);
  const [dnc, setDnc] = useState(initial.dnc);
  const [status, setStatus] = useState<"saved" | "dirty" | "saving" | "error" | "conflict">("saved");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [dup, setDup] = useState<SaveResult["duplicate"]>({ phone: null, ssn: null });
  const [editor, setEditor] = useState(initial.editing);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [missing, setMissing] = useState<ReturnType<typeof missingForSubmit> | null>(null);
  const [done, setDone] = useState(false);
  const [callbackOpen, setCallbackOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // The writing agent this application goes to on submit (any of the company's or a partner agency's).
  const firstSubmit = !initial.returned;
  const [writerId, setWriterId] = useState(initial.writer?.id ?? "");
  const [writerError, setWriterError] = useState(false);
  const people = useQuery({
    queryKey: keys.crm(slug, "people"),
    queryFn: () => crmApi<WriterPeople>(`/api/w/${slug}/crm/people`),
    enabled: firstSubmit,
    staleTime: 60_000,
  });

  // Save machinery: one request at a time; whatever changed meanwhile goes in the next one.
  const version = useRef(initial.version);
  const latest = useRef({ form, typed, answers });
  useLayoutEffect(() => {
    latest.current = { form, typed, answers };
  }, [form, typed, answers]);
  const sentSecrets = useRef<Typed>({});
  const sentAnswers = useRef<Record<string, string>>({ ...(initial.answers ?? {}) });
  const dirty = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const timer = useRef<number | null>(null);
  const stopped = useRef(false);

  const carriers = useQuery({
    queryKey: keys.crm(slug, "carriers"),
    queryFn: () => crmApi<CarrierDTO[]>(`/api/w/${slug}/crm/carriers`),
    staleTime: 60_000,
  });

  const save = useCallback(async (): Promise<void> => {
    // Wait for a save already on its way; whatever changed meanwhile goes in this one.
    while (inFlight.current) await inFlight.current;
    if (stopped.current || !dirty.current) return;
    dirty.current = false;
    const { form: f, typed: t, answers: a } = latest.current;
    const secrets: Typed = {};
    for (const [k, v] of Object.entries(t) as [SecretField, string][]) if (sentSecrets.current[k] !== v) secrets[k] = v;
    const changedAnswers: Record<string, string> = {};
    for (const [k, v] of Object.entries(a)) if ((sentAnswers.current[k] ?? "") !== v) changedAnswers[k] = v;
    setStatus("saving");
    const run = (async () => {
      try {
        const res = await crmApi<SaveResult>(`/api/w/${slug}/crm/leads/${encodeURIComponent(id)}`, {
          method: "PUT",
          body: {
            version: version.current,
            form: f,
            secrets,
            ...(Object.keys(changedAnswers).length ? { answers: changedAnswers } : {}),
          },
        });
        version.current = res.version;
        Object.assign(sentAnswers.current, changedAnswers);
        // A refused (duplicate) SSN is sent again with every save, so the warning stays until it is changed.
        if (res.duplicate.ssn) delete secrets.ssn;
        Object.assign(sentSecrets.current, secrets);
        setMasks(res.masks);
        setSecretOk(res.secretOk);
        setServerAge(res.age);
        setDup(res.duplicate);
        if (res.duplicate.phone)
          toast.error(`This phone number is already in the CRM (Lead ${res.duplicate.phone}). It was not saved.`, {
            id: "crm-duplicate-phone", // one toast, not one per autosave
            duration: 10_000,
          });
        if (res.duplicate.ssn)
          toast.error(`This SSN is already in the CRM (Lead ${res.duplicate.ssn}). It was not saved.`, {
            id: "crm-duplicate-ssn", // one toast, not one per autosave
            duration: 10_000,
          });
        setSavedAt(new Date());
        setStatus(dirty.current ? "dirty" : "saved");
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          stopped.current = true;
          setStatus("conflict");
          toast.error(e.message, { duration: 10_000 });
        } else {
          dirty.current = true; // retried on the next change or blur
          setStatus("error");
        }
      } finally {
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    await run;
  }, [slug, id]);

  const schedule = useCallback(() => {
    dirty.current = true;
    setStatus((s) => (s === "conflict" ? s : "dirty"));
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), AUTOSAVE_MS);
  }, [save]);

  // Save on blur of any field, and before leaving the page.
  const onBlurCapture = (e: React.FocusEvent) => {
    const name = (e.target as HTMLElement).dataset.field;
    if (name) setTouched((s) => (s.has(name) ? s : new Set(s).add(name)));
    if (dirty.current) void save();
  };
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current || inFlight.current) {
        void save();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [save]);

  // Who else has it open: heartbeat while the form is open.
  useEffect(() => {
    const url = `/api/w/${slug}/crm/leads/${encodeURIComponent(id)}/actions`;
    const beat = () =>
      crmApi<{ editing: { id: string; name: string } | null }>(url, { method: "POST", body: { action: "editing", on: true } })
        .then((r) => setEditor(r.editing))
        .catch(() => {});
    void beat();
    const t = window.setInterval(beat, 20_000);
    return () => {
      window.clearInterval(t);
      void fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "editing", on: false }),
        keepalive: true,
      }).catch(() => {});
    };
  }, [slug, id]);

  // Alt+1…8 jumps to a section.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 8) {
        e.preventDefault();
        jumpTo(`section-${n}`);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function update(fn: (f: LeadForm) => LeadForm) {
    setForm((f) => fn(structuredClone(f)));
    schedule();
  }
  function setAnswer(qid: string, value: string) {
    setAnswers((a) => ({ ...a, [qid]: value }));
    schedule();
  }
  function setSecret(field: SecretField, value: string) {
    setTyped((t) => ({ ...t, [field]: value }));
    schedule();
  }

  const known = useMemo(() => {
    const k: Partial<Record<SecretField, boolean>> = {};
    for (const f of Object.keys(secretOk) as SecretField[]) if (typed[f] === undefined) k[f] = secretOk[f];
    return k;
  }, [secretOk, typed]);
  const secretsForCheck = {
    ssn: (typed.ssn ?? "").replace(/\D/g, ""),
    dob: typed.dob ?? "",
    medical: typed.medical ?? "",
    routing: (typed.routing ?? "").replace(/\D/g, ""),
    account: (typed.account ?? "").replace(/\D/g, ""),
    beneficiaryDobs: [typed.beneficiaryDob0 ?? "", typed.beneficiaryDob1 ?? ""],
    answers: {},
  };
  // The primary carrier's application packet.
  const questionsQ = useQuery({
    queryKey: keys.crm(slug, "questions", form.plan.planId),
    queryFn: () => crmApi<CarrierQuestion[]>(`/api/w/${slug}/crm/plans/${form.plan.planId}/questions`),
    enabled: !!form.plan.planId,
    staleTime: 60_000,
  });
  const questions = useMemo(() => (form.plan.planId ? (questionsQ.data ?? []) : []), [form.plan.planId, questionsQ.data]);
  const packet = { questions, answers };
  const missingNow = missingForSubmit(form, secretsForCheck, !!dnc, known, packet);
  const perSection = (n: number) => missingNow.filter((m) => m.section === n).length;
  const totals = useMemo(() => {
    const all = missingForSubmit(
      initial.form!,
      { ssn: "", dob: "", medical: "", routing: "", account: "", beneficiaryDobs: [], answers: {} },
      false,
      {},
      { questions, answers: {} },
    );
    return (n: number) => all.filter((m) => m.section === n).length;
  }, [initial.form, questions]);

  const today = new Date().toISOString().slice(0, 10);
  const age = typed.dob !== undefined ? ageOn(typed.dob, today) : serverAge;

  // Every active product of every carrier, in the configured order: the Primary and Backup carrier lists.
  const products = useMemo(
    () =>
      (carriers.data ?? [])
        .flatMap((c) => c.plans.map((x) => ({ ...x, carrierId: c.id })))
        .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label)),
    [carriers.data],
  );

  async function submit() {
    const m = missingForSubmit(form, secretsForCheck, !!dnc, known, packet);
    if (m.length) {
      setMissing(m);
      return;
    }
    if (firstSubmit && !writerId) {
      setWriterError(true);
      document.getElementById("submit-writer")?.focus();
      return;
    }
    setSubmitting(true);
    try {
      if (timer.current) window.clearTimeout(timer.current);
      dirty.current = true;
      await save();
      if (status === "conflict" || stopped.current) return;
      await crmApi(`/api/w/${slug}/crm/leads/${encodeURIComponent(id)}/actions`, {
        method: "POST",
        body: { action: "submit", version: version.current, ...(firstSubmit && writerId ? { writerId } : {}) },
      });
      stopped.current = true;
      setDone(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not submit.");
    } finally {
      setSubmitting(false);
    }
  }

  async function reveal(field: SecretField) {
    try {
      const r = await crmApi<{ value: string }>(`/api/w/${slug}/crm/leads/${encodeURIComponent(id)}/actions`, {
        method: "POST",
        body: { action: "reveal", field },
      });
      setRevealed((v) => ({ ...v, [field]: r.value }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not show the value.");
    }
  }

  const secret = (field: SecretField, mask: (v: string) => string) => ({
    value: typed[field] ?? (revealed[field] !== undefined ? mask(revealed[field]!) : ""),
    placeholder: masks[field] || undefined,
    onChange: (v: string) => setSecret(field, mask(v)),
    canReveal: !!masks[field] && typed[field] === undefined && revealed[field] === undefined,
    onReveal: () => reveal(field),
  });

  const err = (name: string, bad: boolean, message: string) => (touched.has(name) && bad ? message : undefined);
  const c = form.customer;

  return (
    <div className="bg-slate-50 pb-16 dark:bg-background" onBlurCapture={onBlurCapture}>
      <div className="bg-slate-900 px-4 py-5 text-white sm:px-8">
        <div className="mx-auto flex max-w-5xl flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold sm:text-xl">Closer CRM Application</h1>
            <p className="text-sm text-slate-300">Customer Enrollment Workspace</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button
              type="button"
              className="inline-flex items-center gap-1.5 rounded border border-white/20 px-2 py-1 font-mono text-xs hover:bg-white/10"
              onClick={() => navigator.clipboard.writeText(id).then(() => toast.success("Lead ID copied"))}
              title="Copy Lead ID"
            >
              {id} <CopyIcon className="size-3.5" />
            </button>
            <SaveStatus status={status} savedAt={savedAt} />
          </div>
        </div>
      </div>

      {/* Sticky section bar with completion per section. */}
      <nav aria-label="Sections" className="sticky top-0 z-10 border-b bg-white/95 backdrop-blur dark:bg-background/95">
        <ol className="mx-auto flex max-w-5xl gap-1 overflow-x-auto px-2 py-1.5 [scrollbar-width:none] sm:px-6">
          {SECTION_TITLES.map((title, i) => {
            const n = i + 1;
            const total = totals(n);
            const left = perSection(n);
            return (
              <li key={title} className="shrink-0">
                <button
                  type="button"
                  onClick={() => jumpTo(`section-${n}`)}
                  className="flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium text-slate-700 hover:bg-emerald-50 dark:text-slate-200 dark:hover:bg-emerald-950"
                  title={`Alt+${n}`}
                >
                  <span
                    className={cn(
                      "flex size-5 items-center justify-center rounded-full text-[10px] text-white",
                      total && !left ? "bg-emerald-600" : "bg-slate-400",
                    )}
                  >
                    {total && !left ? "✓" : n}
                  </span>
                  <span className="hidden md:inline">{title}</span>
                  {total ? (
                    <span className="text-muted-foreground">
                      {total - left}/{total}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="mx-auto grid max-w-5xl gap-5 px-3 pt-5 sm:px-6">
        {initial.returnReason ? (
          <div className="flex gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
            <AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-medium">Returned by the writing agent</p>
              <p>{initial.returnReason}</p>
            </div>
          </div>
        ) : null}
        {editor ? (
          <div
            role="status"
            className="rounded-md border border-sky-300 bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-100"
          >
            {editor.name} has this application open. Your changes will not overwrite theirs: if they save first you will be asked
            to reload.
          </div>
        ) : null}
        {status === "conflict" ? (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm"
          >
            Someone else changed this application, so autosave stopped. Reload to see their changes.
            <Button size="sm" variant="outline" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        ) : null}

        <Section n={1}>
          <DncField slug={slug} id={id} dnc={dnc} onUploaded={(r) => (setDnc(r.dnc), (version.current = r.version))} />
        </Section>

        <Section n={2}>
          <Field
            label="Full legal name"
            path="customer.fullName"
            required
            error={err("customer.fullName", !c.fullName.trim(), "Required")}
          >
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={c.fullName}
                onChange={(e) => update((f) => ((f.customer.fullName = e.target.value), f))}
              />
            )}
          </Field>
          <Field
            label="Phone number"
            path="customer.phone"
            required
            error={
              dup.phone
                ? `This phone number is already in the CRM (Lead ${dup.phone}). Duplicate applications are not allowed, so it was not saved.`
                : err("customer.phone", c.phone.replace(/\D/g, "").length !== 10, "Enter 10 digits")
            }
          >
            {(p) => (
              <Input
                {...p}
                inputMode="tel"
                autoComplete="off"
                value={c.phone}
                onChange={(e) => update((f) => ((f.customer.phone = maskPhone(e.target.value)), f))}
              />
            )}
          </Field>
          <Field
            label="Email address"
            path="customer.email"
            error={err("customer.email", !!c.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email), "Check the email")}
          >
            {(p) => (
              <Input
                {...p}
                type="email"
                autoComplete="off"
                value={c.email}
                onChange={(e) => update((f) => ((f.customer.email = e.target.value.trim()), f))}
              />
            )}
          </Field>
          <SecretInput
            label="Date of birth"
            path="dob"
            required
            inputMode="numeric"
            placeholderEmpty="MM/DD/YYYY"
            suffix={age != null ? `Age ${age}` : undefined}
            error={err("dob", typed.dob !== undefined && !parseDate(typed.dob), "Use MM/DD/YYYY")}
            {...secret("dob", maskDate)}
          />
          <SecretInput
            label="SSN"
            path="ssn"
            required
            inputMode="numeric"
            placeholderEmpty="XXX-XX-XXXX"
            error={
              dup.ssn
                ? `This SSN is already in the CRM (Lead ${dup.ssn}). Duplicate applications are not allowed, so it was not saved.`
                : err("ssn", typed.ssn !== undefined && !validSsn(typed.ssn.replace(/\D/g, "")), "Enter a valid 9-digit SSN")
            }
            {...secret("ssn", maskSsn)}
          />
          <Field
            label="Birth state"
            path="customer.birthState"
            required
            error={err("customer.birthState", !c.birthState, "Required")}
          >
            {(p) => (
              <StateSelect
                {...p}
                value={c.birthState}
                onChange={(v) => update((f) => ((f.customer.birthState = v), f))}
                allowOther
              />
            )}
          </Field>
          <Field
            label="Residential address"
            path="customer.address"
            required
            wide
            error={err("customer.address", !c.address.trim(), "Required")}
          >
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={c.address}
                onChange={(e) => update((f) => ((f.customer.address = e.target.value), f))}
              />
            )}
          </Field>
          <Field
            label="City / State / ZIP"
            path="customer.city"
            required
            wide
            error={err("customer.city", !c.city || !c.state || !/^\d{5}(-\d{4})?$/.test(c.zip), "City, state and a 5-digit ZIP")}
          >
            {(p) => (
              <div className="grid grid-cols-[1fr_6rem_7rem] gap-2">
                <Input
                  {...p}
                  aria-label="City"
                  autoComplete="off"
                  value={c.city}
                  onChange={(e) => update((f) => ((f.customer.city = e.target.value), f))}
                />
                <StateSelect aria-label="State" value={c.state} onChange={(v) => update((f) => ((f.customer.state = v), f))} />
                <Input
                  aria-label="ZIP"
                  inputMode="numeric"
                  autoComplete="off"
                  value={c.zip}
                  onChange={(e) => update((f) => ((f.customer.zip = maskZip(e.target.value)), f))}
                />
              </div>
            )}
          </Field>
          <Field label="Height" path="customer.height" required error={err("customer.height", !c.height.trim(), "Required")}>
            {(p) => (
              <Input
                {...p}
                placeholder={`5'8"`}
                autoComplete="off"
                value={c.height}
                onChange={(e) => update((f) => ((f.customer.height = e.target.value), f))}
              />
            )}
          </Field>
          <Field
            label="Weight (lbs)"
            path="customer.weight"
            required
            error={err("customer.weight", !c.weight.trim(), "Required")}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                autoComplete="off"
                value={c.weight}
                onChange={(e) => update((f) => ((f.customer.weight = maskDigits(3)(e.target.value)), f))}
              />
            )}
          </Field>
          <Field label="Smoker status" path="customer.smoker" required error={err("customer.smoker", !c.smoker, "Required")}>
            {(p) => (
              <div role="radiogroup" aria-labelledby={`${p.id}-label`} className="flex gap-2">
                {(["YES", "NO"] as const).map((v, i) => (
                  <label
                    key={v}
                    className={cn(
                      "flex h-9 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border text-sm",
                      c.smoker === v && "border-emerald-600 bg-emerald-50 dark:bg-emerald-950",
                    )}
                  >
                    <input
                      type="radio"
                      name="smoker"
                      id={i === 0 ? p.id : undefined}
                      data-field="customer.smoker"
                      checked={c.smoker === v}
                      onChange={() => update((f) => ((f.customer.smoker = v), f))}
                    />
                    {v === "YES" ? "Yes" : "No"}
                  </label>
                ))}
              </div>
            )}
          </Field>
        </Section>

        <Section n={3}>
          <Field
            label="Primary care physician's full name"
            path="doctor.name"
            required
            error={err("doctor.name", !form.doctor.name.trim(), "Required")}
          >
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={form.doctor.name}
                onChange={(e) => update((f) => ((f.doctor.name = e.target.value), f))}
              />
            )}
          </Field>
          <Field label="Doctor's phone number" path="doctor.phone">
            {(p) => (
              <Input
                {...p}
                inputMode="tel"
                autoComplete="off"
                value={form.doctor.phone}
                onChange={(e) => update((f) => ((f.doctor.phone = maskPhone(e.target.value)), f))}
              />
            )}
          </Field>
          <Field label="Clinic / practice name" path="doctor.clinic">
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={form.doctor.clinic}
                onChange={(e) => update((f) => ((f.doctor.clinic = e.target.value), f))}
              />
            )}
          </Field>
          <Field label="Clinic address" path="doctor.clinicAddress">
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={form.doctor.clinicAddress}
                onChange={(e) => update((f) => ((f.doctor.clinicAddress = e.target.value), f))}
              />
            )}
          </Field>
        </Section>

        <Section n={4}>
          <SecretInput
            label="Health conditions and medications"
            path="medical"
            required
            wide
            multiline
            placeholderEmpty="Conditions, diagnoses, medications and dosages…"
            error={err("medical", typed.medical !== undefined && !typed.medical.trim(), "Required")}
            {...secret("medical", (v) => v)}
          />
        </Section>

        <Section n={5}>
          {form.beneficiaries.map((b, i) => {
            const set = (fn: (x: LeadForm["beneficiaries"][number]) => void) =>
              update((f) => {
                fn(f.beneficiaries[i]!);
                return f;
              });
            const dobField: SecretField = i === 0 ? "beneficiaryDob0" : "beneficiaryDob1";
            const base = `beneficiaries.${i}`;
            return (
              <fieldset key={i} className="col-span-full grid gap-4 sm:grid-cols-2">
                <legend className="col-span-full mb-1 flex w-full items-center justify-between text-sm font-semibold text-emerald-800 dark:text-emerald-300">
                  {i === 0 ? "Primary beneficiary" : "Secondary beneficiary"}
                  {i === 1 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        update((f) => ((f.beneficiaries = f.beneficiaries.slice(0, 1)), f));
                        setSecret("beneficiaryDob1", "");
                      }}
                    >
                      <TrashIcon /> Remove
                    </Button>
                  ) : null}
                </legend>
                <Field
                  label="Full legal name"
                  path={`${base}.fullName`}
                  required={i === 0}
                  error={i === 0 ? err(`${base}.fullName`, !b.fullName.trim(), "Required") : undefined}
                >
                  {(p) => (
                    <Input
                      {...p}
                      autoComplete="off"
                      value={b.fullName}
                      onChange={(e) => set((x) => (x.fullName = e.target.value))}
                    />
                  )}
                </Field>
                <Field
                  label="Relationship to customer"
                  path={`${base}.relationship`}
                  required={i === 0}
                  error={i === 0 ? err(`${base}.relationship`, !b.relationship, "Required") : undefined}
                >
                  {(p) => (
                    <NativeSelect {...p} value={b.relationship} onChange={(e) => set((x) => (x.relationship = e.target.value))}>
                      <option value="">Choose…</option>
                      {RELATIONSHIPS.map((r) => (
                        <option key={r}>{r}</option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
                <SecretInput
                  label="Date of birth"
                  path={dobField}
                  inputMode="numeric"
                  placeholderEmpty="MM/DD/YYYY"
                  {...secret(dobField, maskDate)}
                />
                <Field label="Phone number" path={`${base}.phone`}>
                  {(p) => (
                    <Input
                      {...p}
                      inputMode="tel"
                      autoComplete="off"
                      value={b.phone}
                      onChange={(e) => set((x) => (x.phone = maskPhone(e.target.value)))}
                    />
                  )}
                </Field>
                <Field label="Beneficiary address" path={`${base}.address`} wide>
                  {(p) => (
                    <Input
                      {...p}
                      autoComplete="off"
                      value={b.address}
                      onChange={(e) => set((x) => (x.address = e.target.value))}
                    />
                  )}
                </Field>
              </fieldset>
            );
          })}
          {form.beneficiaries.length < 2 ? (
            <div className="col-span-full">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  update(
                    (f) => (
                      (f.beneficiaries = [...f.beneficiaries, { fullName: "", relationship: "", phone: "", address: "" }]),
                      f
                    ),
                  )
                }
              >
                <PlusIcon /> Add secondary beneficiary
              </Button>
            </div>
          ) : null}
        </Section>

        <Section n={6}>
          <p className="text-sm text-muted-foreground sm:col-span-2" data-testid="carrier-note">
            The primary carrier opens its complete application packet. The backup carrier is recorded as an option only and does
            not create another form.
          </p>
          <Field label="Primary carrier" path="plan.planId" required error={err("plan.planId", !form.plan.planId, "Required")}>
            {(p) => (
              <NativeSelect
                {...p}
                value={form.plan.planId}
                onChange={(e) =>
                  update((f) => {
                    const x = products.find((y) => y.id === e.target.value);
                    f.plan.planId = x?.id ?? "";
                    f.plan.carrierId = x?.carrierId ?? "";
                    f.plan.planType = x?.planType ?? "";
                    if (f.plan.backupPlanId === f.plan.planId) f.plan.backupPlanId = "";
                    return f;
                  })
                }
              >
                <option value="">{carriers.isLoading ? "Loading…" : "Choose a primary carrier…"}</option>
                {products.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field
            label="Backup carrier"
            path="plan.backupPlanId"
            error={err(
              "plan.backupPlanId",
              !!form.plan.backupPlanId && form.plan.backupPlanId === form.plan.planId,
              "Choose a different carrier from the primary",
            )}
          >
            {(p) => (
              <NativeSelect
                {...p}
                value={form.plan.backupPlanId}
                onChange={(e) => update((f) => ((f.plan.backupPlanId = e.target.value), f))}
              >
                <option value="">No backup carrier</option>
                {products.map((x) => (
                  <option key={x.id} value={x.id} disabled={x.id === form.plan.planId}>
                    {x.label}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          {form.plan.planId ? (
            <div className="grid gap-3 rounded-md border bg-muted/20 p-3 sm:col-span-2" data-testid="carrier-questions">
              <p className="text-sm font-medium">
                Application questions: {products.find((x) => x.id === form.plan.planId)?.label ?? "primary carrier"}
              </p>
              {questionsQ.isLoading ? <p className="text-xs text-muted-foreground">Loading the questions…</p> : null}
              {!questionsQ.isLoading && !questions.length ? (
                <p className="text-xs text-muted-foreground">This carrier has no extra application questions.</p>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                {questions.map((q) => (
                  <QuestionField
                    key={q.id}
                    q={q}
                    value={answers[q.id] ?? ""}
                    onChange={(v) => setAnswer(q.id, v)}
                    error={
                      err(
                        `q.${q.id}`,
                        true,
                        answerProblem(q, answers[q.id] ?? "") ?? (q.required && !(answers[q.id] ?? "").trim() ? "Required" : ""),
                      ) || undefined
                    }
                  />
                ))}
              </div>
            </div>
          ) : null}
          <Field label="Plan type" path="plan.planType">
            {(p) => (
              <NativeSelect
                {...p}
                value={form.plan.planType}
                onChange={(e) => update((f) => ((f.plan.planType = e.target.value), f))}
              >
                <option value="">Choose…</option>
                {[...new Set([...PLAN_TYPES, ...products.map((x) => x.planType).filter(Boolean)])].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field
            label="Face amount ($)"
            path="plan.faceAmount"
            required
            error={err("plan.faceAmount", !form.plan.faceAmount, "Required")}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                autoComplete="off"
                value={form.plan.faceAmount}
                onChange={(e) => update((f) => ((f.plan.faceAmount = maskMoney(e.target.value)), f))}
              />
            )}
          </Field>
          <Field
            label="Monthly premium ($)"
            path="plan.monthlyPremium"
            required
            error={err("plan.monthlyPremium", !form.plan.monthlyPremium, "Required")}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                autoComplete="off"
                value={form.plan.monthlyPremium}
                onChange={(e) => update((f) => ((f.plan.monthlyPremium = maskMoney(e.target.value)), f))}
              />
            )}
          </Field>
        </Section>

        <Section n={7}>
          <Field
            label="Bank name"
            path="banking.bankName"
            required
            error={err("banking.bankName", !form.banking.bankName.trim(), "Required")}
          >
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={form.banking.bankName}
                onChange={(e) => update((f) => ((f.banking.bankName = e.target.value), f))}
              />
            )}
          </Field>
          <Field
            label="Account title"
            path="banking.accountTitle"
            required
            error={err("banking.accountTitle", !form.banking.accountTitle.trim(), "Required")}
          >
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={form.banking.accountTitle}
                onChange={(e) => update((f) => ((f.banking.accountTitle = e.target.value), f))}
              />
            )}
          </Field>
          <Field label="Bank address" path="banking.bankAddress" wide>
            {(p) => (
              <Input
                {...p}
                autoComplete="off"
                value={form.banking.bankAddress}
                onChange={(e) => update((f) => ((f.banking.bankAddress = e.target.value), f))}
              />
            )}
          </Field>
          <SecretInput
            label="Routing number"
            path="routing"
            required
            inputMode="numeric"
            placeholderEmpty="9 digits"
            error={
              typed.routing !== undefined && typed.routing.length === 9 && !validRouting(typed.routing)
                ? "This routing number fails the ABA check"
                : err("routing", typed.routing !== undefined && typed.routing.length !== 9, "Enter 9 digits")
            }
            ok={typed.routing !== undefined && validRouting(typed.routing) ? "Valid routing number" : undefined}
            {...secret("routing", maskDigits(9))}
          />
          <SecretInput
            label="Account number"
            path="account"
            required
            inputMode="numeric"
            placeholderEmpty="4 to 17 digits"
            error={err("account", typed.account !== undefined && !/^\d{4,17}$/.test(typed.account), "Enter 4 to 17 digits")}
            {...secret("account", maskDigits(17))}
          />
          <Field
            label="Account type"
            path="banking.accountType"
            required
            error={err("banking.accountType", !form.banking.accountType, "Required")}
          >
            {(p) => (
              <NativeSelect
                {...p}
                value={form.banking.accountType}
                onChange={(e) =>
                  update((f) => ((f.banking.accountType = e.target.value as LeadForm["banking"]["accountType"]), f))
                }
              >
                <option value="">Choose…</option>
                <option value="CHECKING">Checking</option>
                <option value="SAVINGS">Savings</option>
              </NativeSelect>
            )}
          </Field>
          <Field
            label="Draft date"
            path="banking.draftDate"
            required
            error={err("banking.draftDate", !parseDate(form.banking.draftDate), "Use MM/DD/YYYY")}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                placeholder="MM/DD/YYYY"
                autoComplete="off"
                value={form.banking.draftDate}
                onChange={(e) => update((f) => ((f.banking.draftDate = maskDate(e.target.value)), f))}
              />
            )}
          </Field>
          <Field
            label="Future draft date"
            path="banking.futureDraftDate"
            error={err(
              "banking.futureDraftDate",
              !!form.banking.futureDraftDate && !parseDate(form.banking.futureDraftDate),
              "Use MM/DD/YYYY",
            )}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                placeholder="MM/DD/YYYY"
                autoComplete="off"
                value={form.banking.futureDraftDate}
                onChange={(e) => update((f) => ((f.banking.futureDraftDate = maskDate(e.target.value)), f))}
              />
            )}
          </Field>
        </Section>

        <Section n={8}>
          <Field label="Comments / additional notes" path="comments" wide>
            {(p) => (
              <textarea
                {...p}
                rows={4}
                value={form.comments}
                onChange={(e) => update((f) => ((f.comments = e.target.value), f))}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-hidden focus-visible:ring-3 focus-visible:ring-ring/20"
              />
            )}
          </Field>
        </Section>

        <div className="flex flex-wrap items-center justify-end gap-2 rounded-lg border bg-white p-4 dark:bg-card">
          <p className="me-auto text-sm text-muted-foreground">
            {missingNow.length
              ? `${missingNow.length} required ${missingNow.length === 1 ? "field" : "fields"} left`
              : "Everything required is filled in."}
          </p>
          {firstSubmit ? (
            <div className="grid gap-1">
              <Label htmlFor="submit-writer" className="text-xs">
                Assign to writing agent
              </Label>
              <NativeSelect
                id="submit-writer"
                value={writerId}
                aria-invalid={writerError || undefined}
                className={cn("min-w-56", writerError && "border-destructive")}
                onChange={(e) => {
                  setWriterId(e.target.value);
                  setWriterError(false);
                }}
              >
                <option value="">Choose a writing agent…</option>
                <WriterOptions people={people.data} />
              </NativeSelect>
              {writerError ? <span className="text-xs text-destructive">Choose who verifies this application.</span> : null}
            </div>
          ) : initial.writer ? (
            <span className="text-sm text-muted-foreground">Goes back to {initial.writer.name}</span>
          ) : null}
          {!initial.submittedAt ? (
            <Button type="button" variant="outline" onClick={() => setCallbackOpen(true)} disabled={status === "conflict"}>
              <PhoneCallIcon /> Call Back
            </Button>
          ) : null}
          <Button
            type="button"
            onClick={submit}
            disabled={submitting || status === "conflict"}
            className="bg-emerald-700 text-white hover:bg-emerald-700/90"
          >
            {submitting ? <Loader2Icon className="animate-spin" /> : null}
            {initial.returned ? "Resubmit for review" : "Submit for review"}
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          SSNs, bank details, health information and DNC screenshots stay only in these access-controlled CRM fields. Never paste
          them into chat, email or notes.
        </p>
      </div>

      <MissingDialog missing={missing} onClose={() => setMissing(null)} />
      <CallbackDialog
        open={callbackOpen}
        onClose={() => setCallbackOpen(false)}
        onConfirm={async (at) => {
          if (timer.current) window.clearTimeout(timer.current);
          dirty.current = true;
          await save();
          await crmApi(`/api/w/${slug}/crm/leads/${encodeURIComponent(id)}/actions`, {
            method: "POST",
            body: { action: "callback", version: version.current, at },
          });
          stopped.current = true;
          toast.success(`Saved as Callback · ${id}`);
          router.push(`/w/${slug}/crm/mine`);
        }}
      />
      <Dialog open={done} onOpenChange={() => router.push(`/w/${slug}/crm/mine`)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2Icon className="size-5 text-emerald-600" /> Application submitted
            </DialogTitle>
            <DialogDescription>It is now awaiting review and locked for editing.</DialogDescription>
          </DialogHeader>
          <p className="rounded-md bg-muted p-3 text-center font-mono text-base">{id}</p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => navigator.clipboard.writeText(id).then(() => toast.success("Lead ID copied"))}
            >
              <CopyIcon /> Copy Lead ID
            </Button>
            <Button onClick={() => router.push(`/w/${slug}/crm/new`)}>New application</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "start" });
  const target = el.matches("input,select,textarea,button")
    ? el
    : el.querySelector<HTMLElement>("input:not([type=hidden]),select,textarea,button");
  target?.focus({ preventScroll: true });
}

function SaveStatus({ status, savedAt }: { status: string; savedAt: Date | null }) {
  const text =
    status === "saving"
      ? "Saving…"
      : status === "dirty"
        ? "Unsaved changes"
        : status === "error"
          ? "Not saved — retrying"
          : status === "conflict"
            ? "Autosave stopped"
            : savedAt
              ? `Saved ${savedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`
              : "All changes saved";
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn("text-xs", status === "error" || status === "conflict" ? "text-amber-300" : "text-slate-300")}
    >
      {text}
    </span>
  );
}

function Section({ n, children }: { n: number; children: ReactNode }) {
  return (
    <section
      id={`section-${n}`}
      aria-labelledby={`section-${n}-title`}
      className="scroll-mt-14 overflow-hidden rounded-lg border bg-white dark:bg-card"
    >
      <h2 id={`section-${n}-title`} className="bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">
        {n}. {SECTION_TITLES[n - 1]}
      </h2>
      <div className="grid gap-4 p-4 sm:grid-cols-2">{children}</div>
    </section>
  );
}

type FieldProps = { id: string; "data-field": string; "aria-invalid"?: boolean; "aria-describedby"?: string };

function Field({
  label,
  path,
  required,
  wide,
  error,
  hint,
  children,
}: {
  label: string;
  path: string;
  required?: boolean;
  wide?: boolean;
  error?: string;
  hint?: string;
  children: (p: FieldProps) => ReactNode;
}) {
  const id = fieldId(path);
  return (
    <div className={cn("grid content-start gap-1.5", wide && "sm:col-span-2")}>
      <Label htmlFor={id} id={`${id}-label`}>
        {label}
        {required ? <span className="text-destructive"> *</span> : null}
      </Label>
      {children({
        id,
        "data-field": path,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": error || hint ? `${id}-msg` : undefined,
      })}
      {error || hint ? (
        <p id={`${id}-msg`} className={cn("text-xs", error ? "text-destructive" : "text-amber-700 dark:text-amber-400")}>
          {error ?? hint}
        </p>
      ) : null}
    </div>
  );
}

/** One carrier application question, with the input its answer type needs. */
function QuestionField({
  q,
  value,
  onChange,
  error,
}: {
  q: CarrierQuestion;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <Field
      label={q.label}
      path={`q.${q.id}`}
      required={q.required}
      wide={q.kind === "LONG_TEXT"}
      error={error}
      hint={q.help || undefined}
    >
      {(p) =>
        q.kind === "YES_NO" || q.kind === "CHOICE" ? (
          <NativeSelect {...p} value={value} onChange={(e) => onChange(e.target.value)}>
            <option value="">Choose…</option>
            {q.kind === "YES_NO" ? (
              <>
                <option value="YES">Yes</option>
                <option value="NO">No</option>
              </>
            ) : (
              q.options.map((o) => <option key={o}>{o}</option>)
            )}
          </NativeSelect>
        ) : q.kind === "LONG_TEXT" ? (
          <textarea
            {...p}
            rows={3}
            maxLength={answerMax(q.kind)}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-hidden focus-visible:ring-3 focus-visible:ring-ring/20"
          />
        ) : (
          <Input
            {...p}
            autoComplete="off"
            maxLength={answerMax(q.kind)}
            inputMode={q.kind === "NUMBER" ? "decimal" : undefined}
            placeholder={q.kind === "DATE" ? "MM/DD/YYYY" : undefined}
            value={value}
            onChange={(e) => onChange(q.kind === "DATE" ? maskDate(e.target.value) : e.target.value)}
          />
        )
      }
    </Field>
  );
}

/** A secure field: masked by default (last 4), revealed on request (logged), replaced by typing. */
function SecretInput({
  label,
  path,
  required,
  wide,
  multiline,
  inputMode,
  value,
  placeholder,
  placeholderEmpty,
  onChange,
  canReveal,
  onReveal,
  error,
  hint,
  ok,
  suffix,
}: {
  label: string;
  path: string;
  required?: boolean;
  wide?: boolean;
  multiline?: boolean;
  inputMode?: "numeric";
  value: string;
  placeholder?: string;
  placeholderEmpty?: string;
  onChange: (v: string) => void;
  canReveal: boolean;
  onReveal: () => void;
  error?: string;
  hint?: string;
  ok?: string;
  suffix?: string;
}) {
  return (
    <Field label={`${label} (secure)`} path={path} required={required} wide={wide || multiline} error={error} hint={hint ?? ok}>
      {(p) => (
        <div className="flex items-start gap-2">
          {multiline ? (
            <textarea
              {...p}
              rows={4}
              value={value}
              placeholder={placeholder ?? placeholderEmpty}
              onChange={(e) => onChange(e.target.value)}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm outline-hidden placeholder:text-muted-foreground focus-visible:ring-3 focus-visible:ring-ring/20"
              autoComplete="off"
              spellCheck={false}
            />
          ) : (
            <Input
              {...p}
              inputMode={inputMode}
              autoComplete="off"
              spellCheck={false}
              value={value}
              placeholder={placeholder ?? placeholderEmpty}
              onChange={(e) => onChange(e.target.value)}
              className="font-mono"
            />
          )}
          {suffix ? <span className="shrink-0 self-center text-xs font-medium text-muted-foreground">{suffix}</span> : null}
          {canReveal ? (
            <Button
              type="button"
              size="icon"
              variant="outline"
              onClick={onReveal}
              aria-label={`Show ${label}`}
              title="Show (logged)"
            >
              <EyeIcon />
            </Button>
          ) : null}
        </div>
      )}
    </Field>
  );
}

function StateSelect({
  value,
  onChange,
  allowOther,
  ...rest
}: { value: string; onChange: (v: string) => void; allowOther?: boolean } & Partial<FieldProps> & { "aria-label"?: string }) {
  return (
    <NativeSelect {...rest} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">State</option>
      {US_STATES.map((s) => (
        <option key={s}>{s}</option>
      ))}
      {allowOther ? <option value="Outside US">Outside the US</option> : null}
    </NativeSelect>
  );
}

function DncField({
  slug,
  id,
  dnc,
  onUploaded,
}: {
  slug: string;
  id: string;
  dnc: LeadDetailDTO["dnc"];
  onUploaded: (r: { version: number; dnc: { type: string; size: number } }) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return toast.error("Use a PNG, JPG or WebP image.");
    if (file.size > 5 * 1024 * 1024) return toast.error("The screenshot can be at most 5 MB.");
    setBusy(true);
    try {
      const res = await fetch(`/api/w/${slug}/crm/leads/${encodeURIComponent(id)}/dnc`, {
        method: "POST",
        headers: { "content-type": file.type, "x-file-name": "dnc" },
        body: file,
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        version: number;
        dnc: { type: string; size: number };
      };
      if (!res.ok) {
        if (data.error === "CRM_LOCKED") window.location.reload();
        throw new Error(data.error ?? "Upload failed.");
      }
      onUploaded(data);
      setPreview(URL.createObjectURL(file));
      toast.success("DNC screenshot saved");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  // An existing screenshot is shown through a one-minute signed link.
  useEffect(() => {
    if (!dnc || preview) return;
    crmApi<{ url: string }>(`/api/w/${slug}/crm/leads/${encodeURIComponent(id)}/dnc-link`)
      .then((r) => setPreview(r.url))
      .catch(() => {});
  }, [dnc, preview, slug, id]);

  return (
    <div
      className="col-span-full"
      onPaste={(e) => {
        const file = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
        if (file) {
          e.preventDefault();
          void upload(file);
        }
      }}
    >
      <Label htmlFor={fieldId("dnc")}>
        DNC screenshot <span className="text-destructive">*</span>
      </Label>
      <div
        className={cn(
          "mt-1.5 flex flex-wrap items-center gap-4 rounded-md border-2 border-dashed p-4",
          dnc ? "border-emerald-300 bg-emerald-50/50 dark:bg-emerald-950/30" : "border-slate-300",
        )}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) void upload(f);
        }}
      >
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- private, short-lived link
          <img src={preview} alt="DNC screenshot" className="h-24 max-w-48 rounded border object-contain" />
        ) : null}
        <div className="grid gap-1 text-sm">
          <p>
            {dnc ? "Screenshot on file. Upload again to replace it." : "Upload, drop or paste (Ctrl+V) the DNC check screenshot."}
          </p>
          <p className="text-xs text-muted-foreground">PNG, JPG or WebP · up to 5 MB</p>
          <div>
            <Button
              id={fieldId("dnc")}
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {busy ? <Loader2Icon className="animate-spin" /> : <ImageUpIcon />}{" "}
              {dnc ? "Replace screenshot" : "Upload screenshot"}
            </Button>
          </div>
        </div>
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

function MissingDialog({ missing, onClose }: { missing: ReturnType<typeof missingForSubmit> | null; onClose: () => void }) {
  return (
    <Dialog open={!!missing} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Finish these fields first</DialogTitle>
          <DialogDescription>Select a field to jump to it.</DialogDescription>
        </DialogHeader>
        <ul className="grid max-h-80 gap-1 overflow-y-auto">
          {missing?.map((m) => (
            <li key={m.field}>
              <button
                type="button"
                className="w-full rounded px-2 py-1.5 text-start text-sm hover:bg-muted"
                onClick={() => {
                  onClose();
                  window.setTimeout(() => jumpTo(fieldId(m.field)), 50);
                }}
              >
                <span className="text-muted-foreground">{m.section}. </span>
                {m.label}
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function CallbackDialog({
  open,
  onClose,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: (iso: string) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Call back later</DialogTitle>
          <DialogDescription>The application is saved as Callback and you get a reminder at this time.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!value) return;
            setBusy(true);
            try {
              await onConfirm(new Date(value).toISOString());
            } catch (err) {
              toast.error(err instanceof Error ? err.message : "Could not save.");
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="callback-at">Date and time</Label>
            <Input id="callback-at" type="datetime-local" value={value} onChange={(e) => setValue(e.target.value)} required />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !value}>
              Save as Callback
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type WriterPeople = {
  writers: { userId: string; name: string; agencyId?: string | null }[];
  agencies?: { id: string; name: string }[];
};

/** The company's writing agents first, then each partner agency's, so a closer finds the one they were given. */
function WriterOptions({ people }: { people: WriterPeople | undefined }) {
  if (!people) return null;
  const own = people.writers.filter((w) => !w.agencyId);
  return (
    <>
      {own.length ? (
        <optgroup label="Our writing agents">
          {own.map((w) => (
            <option key={w.userId} value={w.userId}>
              {w.name}
            </option>
          ))}
        </optgroup>
      ) : null}
      {(people.agencies ?? []).map((a) => {
        const theirs = people.writers.filter((w) => w.agencyId === a.id);
        return theirs.length ? (
          <optgroup key={a.id} label={a.name}>
            {theirs.map((w) => (
              <option key={w.userId} value={w.userId}>
                {w.name} ({a.name})
              </option>
            ))}
          </optgroup>
        ) : null;
      })}
    </>
  );
}
