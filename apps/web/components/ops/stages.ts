import type { LeadStage } from "@teamhub/db";
import { msg } from "@/lib/i18n/core";

export const STAGES: LeadStage[] = ["NEW", "VERIFICATION", "VALIDATION", "CLOSER", "CONVERTED", "REJECTED"];
export const STAGE_LABEL: Record<LeadStage, string> = {
  NEW: msg("New"),
  VERIFICATION: msg("Verification"),
  VALIDATION: msg("Validation"),
  CLOSER: msg("Closer"),
  CONVERTED: msg("Converted"),
  REJECTED: msg("Rejected"),
};
export const STAGE_TONE: Record<LeadStage, string> = {
  NEW: "border-s-slate-400",
  VERIFICATION: "border-s-sky-600",
  VALIDATION: "border-s-violet-600",
  CLOSER: "border-s-amber-600",
  CONVERTED: "border-s-emerald-600",
  REJECTED: "border-s-red-600",
};
