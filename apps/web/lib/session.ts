import "server-only";
import { type Actor, DomainError, loadActor, NETWORK_BLOCKED } from "@teamhub/core";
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

/** Signed-in user's membership in a workspace; 404 for non-members and deactivated members. */
export const requireActor = cache(async (workspaceSlug: string): Promise<Actor> => {
  const user = await requireUser();
  try {
    return await loadActor(user.id, workspaceSlug, await clientIp());
  } catch (e) {
    if (e instanceof DomainError && e.code === "NOT_FOUND") notFound();
    if (e instanceof DomainError && e.message === NETWORK_BLOCKED) redirect("/network-blocked");
    throw e;
  }
});
