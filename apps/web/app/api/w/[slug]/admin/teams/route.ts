import { createTeam, listTeams } from "@teamhub/core";
import { asObject, workspaceRoute } from "@/lib/api";

export const GET = workspaceRoute(async ({ actor }) => ({ teams: await listTeams(actor) }));

/** Body: { kind: "DEPARTMENT" | "LOCATION" | "CAMPAIGN", name } */
export const POST = workspaceRoute(async ({ actor, body }) => {
  const b = asObject(body);
  const team = await createTeam(actor, { kind: b.kind, name: b.name });
  return { id: team.id };
});
