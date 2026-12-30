import "server-only";
import {
  type Actor,
  DomainError,
  isTechAdmin,
  loadActor,
  loadTechActor,
  loadTechAdmin,
  NETWORK_BLOCKED,
  type TechAdmin,
} from "@teamhub/core";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { auth } from "./auth";

/** Current session for this request (deduplicated per render). */
export const getSession = cache(async () => auth.api.getSession({ headers: await headers() }));

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || null;
}

export async function requireUser() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session.user;
}

/** Whether a page or route path is inside a workspace's Admin console (pages and their API routes). */
export function isAdminPath(path: string | null, workspaceSlug: string): boolean {
  if (!path) return false;
  return (
    path === `/w/${workspaceSlug}/admin` ||
    path.startsWith(`/w/${workspaceSlug}/admin/`) ||
    path.startsWith(`/api/w/${workspaceSlug}/admin/`) ||
    // The Admin console's Channels page manages channel members through this route.
    new RegExp(`^/api/w/${workspaceSlug}/conversations/[0-9a-f-]{36}/members(/[0-9a-f-]{36})?$`).test(path)
  );
}

/**
 * The Tech Administration inside a workspace: only on the workspace's Admin console (the page path comes from the
 * proxy). Null for anyone else and for any other page, so the caller answers 404 as for a non-member.
 */
export async function techActorFor(userId: string, workspaceSlug: string, path: string | null, ip: string | null) {
  if (!isAdminPath(path, workspaceSlug) || !(await isTechAdmin(userId))) return null;
  return loadTechActor(userId, workspaceSlug, ip).catch(() => null);
}

/**
 * Signed-in user's membership in a workspace; 404 for non-members and deactivated members. On the Admin console the
 * Tech Administration gets a Super Admin actor there (actor.tech) without being a member.
 */
export const requireActor = cache(async (workspaceSlug: string): Promise<Actor> => {
  const user = await requireUser();
  try {
    return await loadActor(user.id, workspaceSlug, await clientIp());
  } catch (e) {
    if (e instanceof DomainError && e.code === "NOT_FOUND") {
      const tech = await techActorFor(user.id, workspaceSlug, (await headers()).get("x-path"), await clientIp());
      if (tech) return tech;
    }
    if (e instanceof DomainError && e.code === "NOT_FOUND") notFound();
    if (e instanceof DomainError && e.message === NETWORK_BLOCKED) redirect("/network-blocked");
    throw e;
  }
});

/** The Tech Administration (/tech); 404 for everyone else so the panel cannot be found. */
export const requireTechAdmin = cache(async (): Promise<TechAdmin> => {
  const user = await requireUser();
  try {
    return await loadTechAdmin(user.id, await clientIp());
  } catch {
    notFound();
  }
});
