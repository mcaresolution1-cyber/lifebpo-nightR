"use client";

import { LEAD_STATUS_LABEL, type LeadStatusName, type LeadSummaryDTO } from "@teamhub/core/crm-types";
import { Undo2Icon } from "lucide-react";
import { LEAD_STATUS_STYLE } from "@/components/ui/status";
import { StatusPill } from "@/components/ui/status-pill";

export function StatusBadge({ lead }: { lead: Pick<LeadSummaryDTO, "status" | "returned"> }) {
  const style = LEAD_STATUS_STYLE[lead.status as LeadStatusName];
  return (
    <span className="inline-flex flex-wrap gap-1">
      <StatusPill tone={style.tone} icon={style.icon}>
        {LEAD_STATUS_LABEL[lead.status]}
      </StatusPill>
      {lead.returned ? (
        <StatusPill tone="warning" icon={Undo2Icon}>
          Returned
        </StatusPill>
      ) : null}
    </span>
  );
}

export const dateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "—";

export const shortDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "—";
