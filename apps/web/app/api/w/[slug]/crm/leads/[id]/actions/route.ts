import {
  addComment,
  assignWriter,
  callbackLead,
  invalid,
  markEditing,
  recordOutcome,
  reopenLead,
  returnToCloser,
  revealSecret,
  submitLead,
} from "@teamhub/core";
import { asObject } from "@/lib/api";
import { crmRoute } from "@/lib/crm";

type P = { slug: string; id: string };

/** One endpoint per lead for workflow actions: { action, ...input }. Each action checks its own permission. */
export const POST = crmRoute<P>(async ({ actor, params, body }) => {
  const input = asObject(body);
  const id = params.id;
  switch (input.action) {
    case "submit":
      return submitLead(actor, id, input);
    case "callback":
      return callbackLead(actor, id, input);
    case "assign":
      return assignWriter(actor, id, input);
    case "outcome":
      return recordOutcome(actor, id, input);
    case "return":
      return returnToCloser(actor, id, input);
    case "reopen":
      return reopenLead(actor, id, input);
    case "comment":
      return addComment(actor, id, input);
    case "reveal":
      return revealSecret(actor, id, String(input.field ?? ""));
    case "editing":
      return markEditing(actor, id, input.on !== false);
    default:
      throw invalid("Unknown action.");
  }
});
