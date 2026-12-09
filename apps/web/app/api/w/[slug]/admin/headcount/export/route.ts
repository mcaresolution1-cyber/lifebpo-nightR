import { headcountCsv } from "@teamhub/core";
import { workspaceRoute } from "@/lib/api";
import { csvResponse } from "@/lib/csv-response";

export const GET = workspaceRoute(async ({ actor }) => csvResponse(await headcountCsv(actor), "headcount"));
