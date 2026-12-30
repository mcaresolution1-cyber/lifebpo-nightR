import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";

/** Remembers which partner agency's sign-in page this browser uses, so later sign-ins stay branded. */
const PORTAL_COOKIE = "th_portal";
const PORTAL_SLUG = /^[a-z0-9-]{2,40}$/;

/**
 * Optimistic gate: requests without a session cookie go to sign-in before rendering (a partner agency's people to
 * their agency's sign-in page). Real authorization happens on the server for every page, action and API call.
 */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;

  // The page or route asked for, for server-side checks that depend on it: the Tech Administration may open only a
  // workspace's Admin console. Set here, replacing anything the browser sent.
  if (path.startsWith("/w/") || path.startsWith("/api/w/")) {
    const headers = new Headers(request.headers);
    headers.set("x-path", path);
    if (path.startsWith("/w/") && !getSessionCookie(request)) {
      const url = new URL("/login", request.url);
      url.searchParams.set("next", path);
      const cookie = request.cookies.get(PORTAL_COOKIE)?.value;
      if (cookie && PORTAL_SLUG.test(cookie)) url.pathname = `/a/${cookie}`;
      return NextResponse.redirect(url);
    }
    return NextResponse.next({ request: { headers } });
  }

  // /a/{agency}: the agency's branded sign-in pages. The layout reads the agency from x-portal.
  const portal = /^\/a\/([^/]+)/.exec(path)?.[1];
  if (portal) {
    if (!PORTAL_SLUG.test(portal)) return NextResponse.next();
    const headers = new Headers(request.headers);
    headers.set("x-portal", portal);
    const res = NextResponse.next({ request: { headers } });
    res.cookies.set(PORTAL_COOKIE, portal, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: true });
    return res;
  }
  // The company's own sign-in, chosen from an agency page: forget the agency.
  if (path === "/login" && request.nextUrl.searchParams.get("company") === "1") {
    const headers = new Headers(request.headers);
    headers.set("x-portal", "none");
    const res = NextResponse.next({ request: { headers } });
    res.cookies.delete(PORTAL_COOKIE);
    return res;
  }
  const cookie = request.cookies.get(PORTAL_COOKIE)?.value;
  const remembered = cookie && PORTAL_SLUG.test(cookie) ? cookie : null;
  // Any other way to the company's sign-in (for example a signed-out page) keeps an agency's browser on its own page.
  if (path === "/login" && remembered) {
    const url = new URL(`/a/${remembered}`, request.url);
    url.search = request.nextUrl.search;
    return NextResponse.redirect(url);
  }
  if (path === "/login" || path === "/forgot-password" || path === "/reset-password") return NextResponse.next();

  if (!getSessionCookie(request)) {
    const url = new URL(remembered ? `/a/${remembered}` : "/login", request.url);
    url.searchParams.set("next", path);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/w/:path*",
    "/api/w/:path*",
    "/tech/:path*",
    "/settings/:path*",
    "/no-workspace",
    "/new-workspace",
    "/a/:path*",
    "/login",
    "/forgot-password",
    "/reset-password",
  ],
};
