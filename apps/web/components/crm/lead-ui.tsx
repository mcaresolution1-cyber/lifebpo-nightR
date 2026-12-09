"use client";

import { LEAD_STATUS_LABEL, type LeadStatusName, type LeadSummaryDTO } from "@teamhub/core/crm-types";
import { cn } from "@/lib/utils";

const TONE: Record<LeadStatusName, string> = {
  DRAFT: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  AWAITING_REVIEW: "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  VERIFIED: "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200",
  CALL_AGAIN: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  CALLBACK: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  SCHEDULED_CALL: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200",
  UNABLE_TO_CONTACT: "bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-200",
  NOT_INTERESTED: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200",
  DEAL_CLOSED: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
};

export function StatusBadge({ lead }: { lead: Pick<LeadSummaryDTO, "status" | "returned"> }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      <span
        className={cn("inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap", TONE[lead.status])}
      >
        {LEAD_STATUS_LABEL[lead.status]}
      </span>
      {lead.returned ? (
        <span className="inline-flex items-center rounded border border-amber-400 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-amber-800 dark:text-amber-300">
          Returned
        </span>
      ) : null}
    </span>
  );
}

export const dateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

export const shortDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "—";
