import { type NextRequest, NextResponse } from "next/server";
import { Paths } from "@/config/paths";
import { matchesPath } from "@/lib/active-path";
import { authProxyHeaders, authProxyTarget } from "@/lib/auth-proxy";
import { Cookies } from "@/lib/cookies";
import { env } from "@/lib/env";

/**
 * Auth proxy, then auth guard. (Next 16 renamed the `middleware` convention to `proxy`.)
 *
 * `/api/auth/*` is relayed to the API first, before the guard: login must work with no
 * session cookie (see lib/auth-proxy.ts).
 *
 *
 * This is a **routing** decision, not an authorization one: it checks only that a session
 * cookie exists so we can send an anonymous visitor to /login instead of flashing an empty
 * app shell. The cookie is opaque and HttpOnly — the proxy cannot and must not try to
 * read a user, roles, or permissions out of it. Every API call is authorized server-side.
 */

/**
 * Pages an emailed link opens (ADR-0033). Public, and never redirected for a signed-in
 * visitor: the browser carries the fragment (`#school=…&token=…`) across a redirect, so
 * sending them to /dashboard would drop the link and leave its token in that URL.
 */
const LINK_PATHS = [Paths.ACCEPT_INVITE, Paths.RESET_PASSWORD];

const PUBLIC_PATHS = [Paths.LOGIN, Paths.FORGOT_PASSWORD, ...LINK_PATHS];

function matches(paths: readonly string[], pathname: string): boolean {
  return paths.some((path) => matchesPath(path, pathname));
}

function isPublicPath(pathname: string): boolean {
  return matches(PUBLIC_PATHS, pathname);
}

export function proxy(request: NextRequest): NextResponse {
  const authTarget = authProxyTarget(request.nextUrl, env.API_BASE_URL);
  if (authTarget) {
    return NextResponse.rewrite(authTarget, {
      request: { headers: authProxyHeaders(request.headers, env) },
    });
  }

  const { pathname, search } = request.nextUrl;
  const hasSession = request.cookies.has(Cookies.SESSION);

  if (matches(LINK_PATHS, pathname)) return NextResponse.next();

  // Signed in and heading for the sign-in page, or the bare root (which has no page of
  // its own — only /dashboard, /staff, /students, etc. do): send them where they meant
  // to go.
  if (hasSession && (isPublicPath(pathname) || pathname === "/")) {
    const nextParam = request.nextUrl.searchParams.get("next");
    const target = nextParam?.startsWith("/") ? nextParam : Paths.DASHBOARD;
    return NextResponse.redirect(new URL(target, request.url));
  }

  if (hasSession || isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const loginUrl = new URL(Paths.LOGIN, request.url);
  // Only ever round-trip a same-origin path, so this cannot become an open redirect.
  if (pathname !== "/") loginUrl.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  /**
   * `/api/auth/*`, which `proxy()` relays to the API before any guard runs, then everything
   * except Next internals, other API routes, and static assets. `/api/health` must stay
   * reachable without a session for the platform's uptime checks.
   */
  matcher: [
    "/api/auth/:path*",
    "/((?!_next/static|_next/image|api/|favicon.ico|.*\\.(?:svg|png|jpg|webp)$).*)",
  ],
};
