import "server-only";
import {
  type Actor,
  assertNotShiftLocked,
  DomainError,
  loadActor,
  loadTechAdmin,
  RateLimitError,
  rateLimit,
  ShiftLockedError,
  type TechAdmin,
  UnauthorizedError,
} from "@teamhub/core";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "./auth";
import { isTrustedOrigin } from "./env";
import { techActorFor } from "./session";

type Ctx<P> = { params: Promise<P> };

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

const STATUS: Record<DomainError["code"], number> = { FORBIDDEN: 403, NOT_FOUND: 404, INVALID: 400, CONFLICT: 409 };

/** API writes allowed per person per minute (sending, reacting, uploading…); generous for normal use. */
const WRITES_PER_MINUTE = Number(process.env.API_WRITE_RATE_LIMIT) || 240;

/**
 * Wraps a workspace API route: authenticates the session, loads the caller's membership,
 * blocks cross-site writes, and maps domain errors to HTTP statuses.
 */
export function workspaceRoute<P extends { slug: string }>(
  handler: (args: { actor: Actor; params: P; request: Request; body: unknown; sessionId: string }) => Promise<unknown>,
  /** allowWhenLocked: routes a person may still use behind the post-shift lock (their shift and checking out). */
  opts: { rawBody?: boolean; allowWhenLocked?: boolean } = {},
) {
  return async (request: Request, ctx: Ctx<P>) => {
    const params = await ctx.params;
    const h = await headers();
    if (request.method !== "GET") {
      // CSRF defence: writes must be same-origin JSON requests.
      const origin = h.get("origin");
      if (origin && !isTrustedOrigin(origin)) return json(403, { error: "Cross-site request blocked." });
      if (opts.rawBody) {
        // File uploads: a custom header forces a CORS preflight, so other sites cannot send one.
        if (!h.get("x-file-name")) return json(400, { error: "Missing file name." });
      } else if (!(h.get("content-type") ?? "").includes("application/json")) return json(415, { error: "Use JSON." });
    }
    const session = await auth.api.getSession({ headers: h });
    if (!session) return json(401, { error: "Sign in again." });
    let body: unknown = undefined;
    if (request.method !== "GET" && !opts.rawBody) {
      try {
        body = await request.json();
      } catch {
        return json(400, { error: "Invalid JSON." });
      }
    }
    try {
      const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
      const actor = await loadActor(session.user.id, params.slug, ip).catch(async (e: unknown) => {
        // The Tech Administration may use the Admin console's routes without being a member.
        if (!(e instanceof DomainError && e.code === "NOT_FOUND")) throw e;
        const tech = await techActorFor(session.user.id, params.slug, new URL(request.url).pathname, ip);
        if (!tech) throw e;
        return tech;
      });
      if (!opts.allowWhenLocked && !actor.tech) await assertNotShiftLocked(actor);
      if (request.method !== "GET") await rateLimit(`api:${session.user.id}`, WRITES_PER_MINUTE);
      const data = await handler({ actor, params, request, body, sessionId: session.session.id });
      if (data instanceof Response) return data;
      return json(200, data ?? { ok: true });
    } catch (e) {
      if (e instanceof RateLimitError) return json(429, { error: e.message });
      // 423 Locked: the app shows its lock screen.
      if (e instanceof ShiftLockedError) return json(423, { error: e.message, lock: e.lock });
      if (e instanceof DomainError) return json(STATUS[e.code], { error: e.message });
      console.error(e);
      return json(500, { error: "Something went wrong." });
    }
  };
}

/** Wraps a Tech Administration API route (/api/tech/…): same checks as workspace routes; 404 for everyone else. */
export function techRoute<P>(
  handler: (args: { tech: TechAdmin; params: P; request: Request; body: unknown }) => Promise<unknown>,
) {
  return async (request: Request, ctx: Ctx<P>) => {
    const params = await ctx.params;
    const h = await headers();
    if (request.method !== "GET") {
      const origin = h.get("origin");
      if (origin && !isTrustedOrigin(origin)) return json(403, { error: "Cross-site request blocked." });
      if (!(h.get("content-type") ?? "").includes("application/json")) return json(415, { error: "Use JSON." });
    }
    const session = await auth.api.getSession({ headers: h });
    if (!session) return json(401, { error: "Sign in again." });
    let body: unknown = undefined;
    if (request.method !== "GET") {
      try {
        body = await request.json();
      } catch {
        return json(400, { error: "Invalid JSON." });
      }
    }
    try {
      const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
      const tech = await loadTechAdmin(session.user.id, ip);
      if (request.method !== "GET") await rateLimit(`api:${session.user.id}`, WRITES_PER_MINUTE);
      const data = await handler({ tech, params, request, body });
      if (data instanceof Response) return data;
      return json(200, data ?? { ok: true });
    } catch (e) {
      if (e instanceof RateLimitError) return json(429, { error: e.message });
      if (e instanceof DomainError) return json(STATUS[e.code], { error: e.message });
      console.error(e);
      return json(500, { error: "Something went wrong." });
    }
  };
}

export function asObject(body: unknown): Record<string, unknown> {
  return body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
}

/**
 * Wraps a route called by other systems with a token (bot API, incoming webhooks): no session or cookies,
 * so no CSRF check; JSON in and out, 401 for a bad token.
 */
export function integrationRoute<P>(handler: (args: { params: P; request: Request; body: unknown }) => Promise<unknown>) {
  return async (request: Request, ctx: Ctx<P>) => {
    const params = await ctx.params;
    let body: unknown = undefined;
    if (request.method !== "GET") {
      if (!(request.headers.get("content-type") ?? "").includes("application/json"))
        return json(415, { error: "Send JSON (Content-Type: application/json)." });
      try {
        body = await request.json();
      } catch {
        return json(400, { error: "Invalid JSON." });
      }
    }
    try {
      const data = await handler({ params, request, body });
      return json(200, data ?? { ok: true });
    } catch (e) {
      if (e instanceof UnauthorizedError) return json(401, { error: e.message });
      if (e instanceof RateLimitError) return json(429, { error: e.message });
      if (e instanceof DomainError) return json(STATUS[e.code], { error: e.message });
      console.error(e);
      return json(500, { error: "Something went wrong." });
    }
  };
}
