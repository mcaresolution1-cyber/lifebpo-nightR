import { prisma } from "@teamhub/db";

/**
 * Number check: looks a lead's phone number up on do-not-call / blacklist sources before anyone works it.
 * Sources are pluggable. The workspace's own do-not-call list is always checked; an external lookup service is
 * added when NUMBER_CHECK_URL is set. The combined result and its time are stored on the lead.
 */

export interface NumberCheckInput {
  workspaceId: string;
  /** Normalized number (digits, with "+" when international). */
  phone: string;
  /** Keyed hash of the number (see pii.ts), for lists that store hashes. */
  phoneHash: string;
}

export interface NumberCheckResult {
  listed: boolean;
  /** Why it is listed, or a short note from the source. */
  detail: string;
}

export interface NumberCheckProvider {
  /** Shown on the lead as the source of the result. */
  name: string;
  check(input: NumberCheckInput): Promise<NumberCheckResult>;
}

export interface CombinedCheck {
  status: "CLEAR" | "FLAGGED" | "ERROR";
  source: string;
  detail: string;
  checkedAt: Date;
}

/** The workspace's own list, kept by lead managers. */
export const internalDncProvider: NumberCheckProvider = {
  name: "Internal do-not-call list",
  async check({ workspaceId, phoneHash }) {
    const hit = await prisma.dncEntry.findUnique({ where: { workspaceId_phoneHash: { workspaceId, phoneHash } } });
    return hit ? { listed: true, detail: hit.reason || "On the internal do-not-call list." } : { listed: false, detail: "" };
  },
};

/**
 * A lookup service reached over HTTPS: POST {"phone": "+1555…"} with a bearer token; it answers
 * {"listed": boolean, "reason"?: string}. Any other answer, a timeout or an error status counts as a failed check.
 */
export function httpNumberCheckProvider(opts: {
  url: string;
  token?: string;
  name?: string;
  timeoutMs?: number;
}): NumberCheckProvider {
  return {
    name: opts.name ?? "External number check",
    async check({ phone }) {
      const res = await fetch(opts.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) },
        body: JSON.stringify({ phone }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 5000),
      });
      if (!res.ok) throw new Error(`The number check service answered ${res.status}.`);
      const body = (await res.json()) as { listed?: unknown; reason?: unknown };
      if (typeof body.listed !== "boolean") throw new Error("The number check service gave an unexpected answer.");
      return { listed: body.listed, detail: typeof body.reason === "string" ? body.reason.slice(0, 300) : "" };
    },
  };
}

const holder = globalThis as unknown as { __teamhubNumberCheck?: NumberCheckProvider[] };

/** Replaces the configured sources (tests, or a deployment wiring its own provider). */
export function setNumberCheckProviders(providers: NumberCheckProvider[] | null) {
  holder.__teamhubNumberCheck = providers ?? undefined;
}

export function numberCheckProviders(): NumberCheckProvider[] {
  if (holder.__teamhubNumberCheck) return holder.__teamhubNumberCheck;
  const list = [internalDncProvider];
  const url = process.env.NUMBER_CHECK_URL;
  if (url)
    list.push(httpNumberCheckProvider({ url, token: process.env.NUMBER_CHECK_TOKEN, name: process.env.NUMBER_CHECK_NAME }));
  return list;
}

/** Runs every source; listed anywhere means FLAGGED, a failing source (and no listing) means ERROR. */
export async function runNumberCheck(input: NumberCheckInput, now = () => new Date()): Promise<CombinedCheck> {
  const providers = numberCheckProviders();
  const results = await Promise.allSettled(providers.map((p) => p.check(input)));
  const flagged: string[] = [];
  const failed: string[] = [];
  results.forEach((r, i) => {
    const name = providers[i]!.name;
    if (r.status === "rejected") failed.push(`${name}: ${(r.reason as Error)?.message ?? "failed"}`);
    else if (r.value.listed) flagged.push(r.value.detail ? `${name}: ${r.value.detail}` : name);
  });
  const source = providers.map((p) => p.name).join(", ");
  if (flagged.length) return { status: "FLAGGED", source, detail: flagged.join("; "), checkedAt: now() };
  if (failed.length) return { status: "ERROR", source, detail: failed.join("; "), checkedAt: now() };
  return { status: "CLEAR", source, detail: "", checkedAt: now() };
}
