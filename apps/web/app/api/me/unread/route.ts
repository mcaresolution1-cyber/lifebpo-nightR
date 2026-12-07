import { unreadTotalsForUser } from "@teamhub/core";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";

/** Unread totals per workspace slug, for the workspace switcher. */
export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  return NextResponse.json(await unreadTotalsForUser(session.user.id), { headers: { "cache-control": "no-store" } });
}
