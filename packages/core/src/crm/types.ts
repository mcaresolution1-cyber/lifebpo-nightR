/** CRM labels and data shapes shared with the browser (no server imports here). */

export type CrmRoleName = "CLOSER" | "WRITER" | "LEADER" | "ADMIN" | "SUPER_ADMIN";

export type LeadStatusName =
  | "DRAFT"
  | "AWAITING_REVIEW"
  | "VERIFIED"
  | "CALL_AGAIN"
  | "CALLBACK"
  | "SCHEDULED_CALL"
  | "UNABLE_TO_CONTACT"
  | "NOT_INTERESTED"
  | "DEAL_CLOSED";

export const CRM_ROLE_LABEL: Record<CrmRoleName, string> = {
  CLOSER: "Closer",
  WRITER: "Writing Agent",
  LEADER: "Team Leader",
  ADMIN: "Admin",
  SUPER_ADMIN: "Super Admin",
};

export const LEAD_STATUSES: LeadStatusName[] = [
  "DRAFT",
  "AWAITING_REVIEW",
  "VERIFIED",
  "CALL_AGAIN",
  "CALLBACK",
  "SCHEDULED_CALL",
  "UNABLE_TO_CONTACT",
  "NOT_INTERESTED",
  "DEAL_CLOSED",
];

export const LEAD_STATUS_LABEL: Record<LeadStatusName, string> = {
  DRAFT: "Draft",
  AWAITING_REVIEW: "Awaiting review",
  VERIFIED: "Verified",
  CALL_AGAIN: "Call again",
  CALLBACK: "Callback",
  SCHEDULED_CALL: "Scheduled Call",
  UNABLE_TO_CONTACT: "Unable to contact",
  NOT_INTERESTED: "Not interested",
  DEAL_CLOSED: "Deal Closed",
};

/** Outcomes a writing agent records. */
export const OUTCOME_STATUSES = [
  "VERIFIED",
  "CALL_AGAIN",
  "SCHEDULED_CALL",
  "UNABLE_TO_CONTACT",
  "NOT_INTERESTED",
  "DEAL_CLOSED",
] as const satisfies readonly LeadStatusName[];
export type OutcomeStatus = (typeof OUTCOME_STATUSES)[number];

export const FINAL_STATUSES: LeadStatusName[] = ["NOT_INTERESTED", "DEAL_CLOSED"];
export const FOLLOW_UP_STATUSES: LeadStatusName[] = ["CALL_AGAIN", "SCHEDULED_CALL", "CALLBACK"];

export interface PersonRef {
  id: string;
  name: string;
}

export interface LeadRights {
  /** "summary": ID, client name, status and dates only (a closer after submitting). */
  view: "summary" | "full";
  edit: boolean;
  submit: boolean;
  assign: boolean;
  outcome: boolean;
  returnToCloser: boolean;
  reopen: boolean;
  download: boolean;
  reveal: boolean;
  comment: boolean;
}

export interface LeadSummaryDTO {
  id: string;
  status: LeadStatusName;
  clientName: string;
  closer: PersonRef;
  writer: PersonRef | null;
  /** The partner agency working this lead, if any. */
  agency: { id: string; name: string } | null;
  teamName: string | null;
  /** Primary carrier (the product's dropdown label). */
  carrier: string | null;
  plan: string | null;
  /** Backup carrier, recorded only; null when none. */
  backupCarrier: string | null;
  monthlyPremiumCents: number | null;
  faceAmountCents: number | null;
  followUpAt: string | null;
  returned: boolean;
  submittedAt: string | null;
  assignedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Only the summary is visible to me (a closer after submitting). */
  limited: boolean;
}

export type Masks = Record<"ssn" | "dob" | "medical" | "routing" | "account" | "beneficiaryDob0" | "beneficiaryDob1", string>;

export interface LeadEventDTO {
  id: string;
  kind: string;
  actor: PersonRef;
  fromStatus: LeadStatusName | null;
  toStatus: LeadStatusName | null;
  note: string | null;
  createdAt: string;
}

export interface LeadCommentDTO {
  id: string;
  author: PersonRef;
  body: string;
  createdAt: string;
}

export interface LeadDetailDTO extends LeadSummaryDTO {
  version: number;
  rights: LeadRights;
  returnReason: string | null;
  /** Full form (non-sensitive fields); null for the summary view. */
  form: import("./form").LeadForm | null;
  /** Masked sensitive values ("" when empty). */
  masks: Masks | null;
  secretOk: SecretOk | null;
  /** Age from the date of birth, without revealing it. */
  age: number | null;
  dnc: { type: string; size: number } | null;
  /** Someone else who has the form open right now. */
  editing: PersonRef | null;
  /** Answers to the primary carrier's questions by question id; only for people who may see sensitive details. */
  answers: Record<string, string> | null;
  /** The primary carrier's questions with their answers (answer null: hidden from this person). */
  packet: PacketItem[] | null;
  events: LeadEventDTO[];
  comments: LeadCommentDTO[];
}

export interface PacketItem {
  id: string;
  label: string;
  kind: import("./form").QuestionKind;
  required: boolean;
  answer: string | null;
  /** The question was removed from the carrier after it was answered. */
  removed: boolean;
}

/** Which saved secure fields hold a complete, valid value (the browser cannot check what it only sees masked). */
export type SecretOk = Record<keyof Masks, boolean>;

export interface SaveResult {
  version: number;
  masks: Masks;
  secretOk: SecretOk;
  age: number | null;
  /**
   * The Lead ID that already has the phone number / SSN just entered; that value was not saved
   * (one application per phone number and per SSN).
   */
  duplicate: { phone: string | null; ssn: string | null };
}

export interface CrmMe {
  role: CrmRoleName;
  name: string;
}

export const money = (cents: number | null | undefined) =>
  cents == null ? "—" : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
