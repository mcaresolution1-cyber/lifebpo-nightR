import { z } from "zod";

/**
 * The closer application form: exactly the fields of the eight sections. Sensitive values (SSN, dates of birth,
 * medical notes, routing and account numbers) are kept apart in `LeadSecrets` and stored encrypted.
 */

const s = (max = 200) => z.string().max(max).default("");

export const customerSchema = z.object({
  fullName: s(120),
  phone: s(30),
  email: s(160),
  birthState: s(40),
  address: s(200),
  city: s(80),
  state: s(40),
  zip: s(12),
  height: s(20),
  weight: s(20),
  smoker: z.enum(["", "YES", "NO"]).default(""),
});

export const doctorSchema = z.object({ name: s(120), phone: s(30), clinic: s(160), clinicAddress: s(200) });

export const beneficiarySchema = z.object({ fullName: s(120), relationship: s(60), phone: s(30), address: s(200) });

export const planSchema = z.object({
  /** Set from the primary carrier's product. */
  carrierId: s(64),
  /** Primary carrier (a carrier's product): opens its complete application packet. */
  planId: s(64),
  /** Backup carrier (a product), or "" for none: recorded only, opens no form. */
  backupPlanId: s(64),
  planType: s(40),
  /** Dollars as typed ("25000" or "25,000.00"). */
  faceAmount: s(20),
  monthlyPremium: s(20),
});

export const bankingSchema = z.object({
  bankName: s(120),
  accountTitle: s(120),
  bankAddress: s(200),
  accountType: z.enum(["", "CHECKING", "SAVINGS"]).default(""),
  draftDate: s(10),
  futureDraftDate: s(10),
});

export const leadFormSchema = z.object({
  customer: customerSchema.default(customerSchema.parse({})),
  doctor: doctorSchema.default(doctorSchema.parse({})),
  beneficiaries: z
    .array(beneficiarySchema)
    .min(1)
    .max(2)
    .default([beneficiarySchema.parse({})]),
  plan: planSchema.default(planSchema.parse({})),
  banking: bankingSchema.default(bankingSchema.parse({})),
  comments: s(4000),
});

export type LeadForm = z.infer<typeof leadFormSchema>;

/** Encrypted together. `beneficiaryDobs[i]` belongs to `beneficiaries[i]`. */
export const secretsSchema = z.object({
  ssn: s(11),
  dob: s(10),
  medical: s(4000),
  routing: s(9),
  account: s(17),
  beneficiaryDobs: z.array(s(10)).max(2).default([]),
  /**
   * Answers to the primary carrier's application questions, by question id. The question text is copied with each
   * answer so an answer stays readable after an admin rewords or removes the question.
   */
  answers: z.record(z.string().max(64), z.object({ label: s(300), answer: s(2000) })).default({}),
});

export type LeadSecrets = z.infer<typeof secretsSchema>;
export type SecretField = "ssn" | "dob" | "medical" | "routing" | "account" | "beneficiaryDob0" | "beneficiaryDob1";
export const SECRET_FIELDS: SecretField[] = ["ssn", "dob", "medical", "routing", "account", "beneficiaryDob0", "beneficiaryDob1"];

/** Changes to secrets: only fields that were typed are sent; "" clears one. */
export const secretPatchSchema = z
  .object({
    ssn: z.string().max(11),
    dob: z.string().max(10),
    medical: z.string().max(4000),
    routing: z.string().max(9),
    account: z.string().max(17),
    beneficiaryDob0: z.string().max(10),
    beneficiaryDob1: z.string().max(10),
  })
  .partial()
  .strict();

export type SecretPatch = z.infer<typeof secretPatchSchema>;

// ── Carrier application questions (set up per product by CRM admins) ──

export const QUESTION_KINDS = ["YES_NO", "TEXT", "LONG_TEXT", "NUMBER", "DATE", "CHOICE"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
export const QUESTION_KIND_LABEL: Record<QuestionKind, string> = {
  YES_NO: "Yes / No",
  TEXT: "Short answer",
  LONG_TEXT: "Long answer",
  NUMBER: "Number",
  DATE: "Date (MM/DD/YYYY)",
  CHOICE: "One of a list",
};

export interface CarrierQuestion {
  id: string;
  label: string;
  help: string;
  kind: QuestionKind;
  options: string[];
  required: boolean;
}

/** The longest answer each kind takes. */
export const answerMax = (kind: QuestionKind) => (kind === "LONG_TEXT" ? 2000 : 500);

/** Why an answer is not acceptable for its question, or null when it is (empty answers are checked separately). */
export function answerProblem(q: Pick<CarrierQuestion, "kind" | "options">, value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (v.length > answerMax(q.kind)) return "Too long";
  switch (q.kind) {
    case "YES_NO":
      return v === "YES" || v === "NO" ? null : "Choose Yes or No";
    case "NUMBER":
      return /^-?\d{1,12}(\.\d{1,4})?$/.test(v.replace(/,/g, "")) ? null : "Enter a number";
    case "DATE":
      return parseDate(v) ? null : "Use MM/DD/YYYY";
    case "CHOICE":
      return q.options.includes(v) ? null : "Choose one of the options";
    default:
      return null;
  }
}

/** How an answer reads in the drawer and the PDF. */
export const answerText = (q: Pick<CarrierQuestion, "kind">, value: string) =>
  q.kind === "YES_NO" ? (value === "YES" ? "Yes" : value === "NO" ? "No" : value) : value;

export function emptyForm(): LeadForm {
  return leadFormSchema.parse({});
}

export function emptySecrets(): LeadSecrets {
  return secretsSchema.parse({});
}

export function applySecretPatch(cur: LeadSecrets, p: SecretPatch): LeadSecrets {
  const next = { ...cur, beneficiaryDobs: [...cur.beneficiaryDobs] };
  if (p.ssn !== undefined) next.ssn = p.ssn.replace(/\D/g, "");
  if (p.dob !== undefined) next.dob = p.dob;
  if (p.medical !== undefined) next.medical = p.medical;
  if (p.routing !== undefined) next.routing = p.routing.replace(/\D/g, "");
  if (p.account !== undefined) next.account = p.account.replace(/\D/g, "");
  if (p.beneficiaryDob0 !== undefined) next.beneficiaryDobs[0] = p.beneficiaryDob0;
  if (p.beneficiaryDob1 !== undefined) next.beneficiaryDobs[1] = p.beneficiaryDob1;
  return next;
}

export function secretValue(sec: LeadSecrets, f: SecretField): string {
  if (f === "beneficiaryDob0") return sec.beneficiaryDobs[0] ?? "";
  if (f === "beneficiaryDob1") return sec.beneficiaryDobs[1] ?? "";
  return sec[f];
}

// ── checks ──

/** ABA routing number checksum (3-7-1 weights). */
export function validRouting(r: string): boolean {
  if (!/^\d{9}$/.test(r)) return false;
  const d = [...r].map(Number);
  const sum = 3 * (d[0]! + d[3]! + d[6]!) + 7 * (d[1]! + d[4]! + d[7]!) + (d[2]! + d[5]! + d[8]!);
  return sum % 10 === 0 && r !== "000000000";
}

export function validSsn(v: string): boolean {
  if (!/^\d{9}$/.test(v)) return false;
  const a = v.slice(0, 3);
  return a !== "000" && a !== "666" && a[0] !== "9" && v.slice(3, 5) !== "00" && v.slice(5) !== "0000";
}

/** "MM/DD/YYYY" or "YYYY-MM-DD" → "YYYY-MM-DD", or null. */
export function parseDate(v: string): string | null {
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else {
    match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
    if (!match) return null;
    [m, d, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function ageOn(dob: string, today: string): number | null {
  const a = parseDate(dob);
  if (!a) return null;
  const [y, m, d] = a.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age--;
  return age >= 0 && age < 130 ? age : null;
}

/** "$1,234.50" → 123450 cents; null when empty or not a number. */
export function toCents(v: string): number | null {
  const t = v.replace(/[$,\s]/g, "");
  if (!t) return null;
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digits = (v: string) => v.replace(/\D/g, "");

export interface MissingField {
  section: number;
  field: string;
  label: string;
}

/**
 * Everything that must be filled in (and valid) before an application can be submitted.
 * `hasDnc`: whether the DNC screenshot is uploaded.
 */
export function missingForSubmit(
  f: LeadForm,
  sec: LeadSecrets,
  hasDnc: boolean,
  /** Secure fields already saved on the server (the browser only has their masks). */
  known: Partial<Record<SecretField, boolean>> = {},
  /** The primary carrier's application questions and the answers so far (by question id). */
  packet: { questions: CarrierQuestion[]; answers: Record<string, string> } = { questions: [], answers: {} },
): MissingField[] {
  const out: MissingField[] = [];
  const need = (ok: boolean, section: number, field: string, label: string) => {
    if (!ok) out.push({ section, field, label });
  };
  need(hasDnc, 1, "dnc", "DNC screenshot");
  const c = f.customer;
  need(!!c.fullName.trim(), 2, "customer.fullName", "Full legal name");
  need(digits(c.phone).length === 10, 2, "customer.phone", "Phone number (10 digits)");
  need(!c.email || EMAIL.test(c.email), 2, "customer.email", "Email address (valid)");
  need(!!known.dob || !!parseDate(sec.dob), 2, "dob", "Date of birth");
  need(!!known.ssn || validSsn(sec.ssn), 2, "ssn", "SSN (9 digits)");
  need(!!c.birthState.trim(), 2, "customer.birthState", "Birth state");
  need(!!c.address.trim(), 2, "customer.address", "Residential address");
  need(!!c.city.trim() && !!c.state.trim() && /^\d{5}(-\d{4})?$/.test(c.zip), 2, "customer.city", "City / State / ZIP");
  need(!!c.height.trim(), 2, "customer.height", "Height");
  need(!!c.weight.trim(), 2, "customer.weight", "Weight");
  need(!!c.smoker, 2, "customer.smoker", "Smoker status");
  need(!!f.doctor.name.trim(), 3, "doctor.name", "Primary care physician");
  need(!!known.medical || !!sec.medical.trim(), 4, "medical", "Health conditions and medications");
  const b = f.beneficiaries[0]!;
  need(!!b.fullName.trim(), 5, "beneficiaries.0.fullName", "Primary beneficiary name");
  need(!!b.relationship.trim(), 5, "beneficiaries.0.relationship", "Relationship to customer");
  need(!!f.plan.planId, 6, "plan.planId", "Primary carrier");
  need(!f.plan.backupPlanId || f.plan.backupPlanId !== f.plan.planId, 6, "plan.backupPlanId", "Backup carrier (not the primary)");
  for (const q of packet.questions) {
    const a = packet.answers[q.id] ?? "";
    if (q.required) need(!!a.trim(), 6, `q.${q.id}`, q.label);
    const problem = answerProblem(q, a);
    need(!problem, 6, `q.${q.id}`, `${q.label} (${problem})`);
  }
  need(toCents(f.plan.faceAmount) !== null, 6, "plan.faceAmount", "Face amount");
  need(toCents(f.plan.monthlyPremium) !== null, 6, "plan.monthlyPremium", "Monthly premium");
  const k = f.banking;
  need(!!k.bankName.trim(), 7, "banking.bankName", "Bank name");
  need(!!k.accountTitle.trim(), 7, "banking.accountTitle", "Account title");
  need(!!known.routing || validRouting(sec.routing), 7, "routing", "Routing number (valid ABA)");
  need(!!known.account || /^\d{4,17}$/.test(sec.account), 7, "account", "Account number");
  need(!!k.accountType, 7, "banking.accountType", "Account type");
  need(!!parseDate(k.draftDate), 7, "banking.draftDate", "Draft date");
  return out;
}

export const SECTION_TITLES = [
  "DNC Verification",
  "Customer Information",
  "Doctor's Information",
  "Medical Information",
  "Beneficiary Information",
  "Carrier and Plan Selection",
  "Banking and Draft Information",
  "Closer Comments",
] as const;
