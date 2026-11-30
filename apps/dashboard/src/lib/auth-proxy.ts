/**
 * The same-origin auth proxy: `/api/auth/*` on this server relays to `<API_BASE_URL>/auth/*`.
 *
 * Why a proxy at all: the cookie-bearing endpoints (login, refresh, logout) must not be
 * called cross-origin. A tenant subdomain (<slug>.app.<platform-domain>) and the API's own
 * host are, in local dev, DIFFERENT "sites" for SameSite purposes — "localhost" has no
 * public-suffix structure, so browsers treat it as its own effective TLD (the same rule
 * behind the Domain=.localhost rejection noted in apps/api/core/rbac/views.py). A
 * SameSite=Lax refresh cookie set on one is never sent back on a fetch to the other, so
 * session restore would silently fail past the 15-minute access-token lifetime. A
 * same-origin proxy sidesteps SameSite entirely.
 *
 * Why `proxy.ts` and not `next.config.ts` `rewrites()`: a rewrite's destination is read when
 * the config loads, which a standalone build fixes at `next build`; `proxy.ts` reads
 * `API_BASE_URL` per process, so one image serves every environment. An external
 * `NextResponse.rewrite()` takes the same path a config rewrite did (Next 16.3.1,
 * `next/dist`): `server/lib/router-utils/resolve-routes.js:466-475` returns an absolute
 * rewrite as finished, `server/lib/router-server.js:415-417` hands it to `proxyRequest`, and
 * `router-utils/proxy-request.js:28-40,113-116` pipes request and response through httpxy
 * (cookies, `Set-Cookie`, status, body, no redirect following, 30 s timeout). Request header
 * overrides (`rewrite(url, { request: { headers } })`) replace the forwarded request's headers
 * wholesale (`resolve-routes.js:413-438`), which is what lets `authProxyHeaders` drop forged
 * client-IP headers.
 */
import {
  CLIENT_IP_HEADER,
  CLIENT_IP_HEADER_PREFIX,
  CLIENT_IP_SIGNATURE_HEADER,
  clientIpFromForwardedFor,
  signClientIp,
} from "./client-ip-signature";
import { Regex } from "./regex";

const AUTH_PROXY_PREFIX = "/api/auth/";
const API_AUTH_SEGMENT = "/auth/";
const DOT_SEGMENTS = new Set([".", ".."]);

/** `rest` must never climb out of `/auth/` on the API, even once the API decodes it. */
function escapesPrefix(rest: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return true;
  }
  return decoded.split(Regex.PATH_SEPARATOR).some((segment) => DOT_SEGMENTS.has(segment));
}

/** `/api/auth/<rest>?<query>` → `<apiBaseUrl>/auth/<rest>?<query>`; `null` for any other path. */
export function authProxyTarget(url: URL, apiBaseUrl: string): URL | null {
  if (!url.pathname.startsWith(AUTH_PROXY_PREFIX)) return null;
  const rest = url.pathname.slice(AUTH_PROXY_PREFIX.length);
  if (!rest || escapesPrefix(rest)) return null;
  const base = apiBaseUrl.endsWith("/") ? apiBaseUrl.slice(0, -1) : apiBaseUrl;
  return new URL(`${base}${API_AUTH_SEGMENT}${rest}${url.search}`);
}

export interface ClientIpConfig {
  NUM_PROXIES: number;
  /** Newest first; the first key signs. */
  DASHBOARD_CLIENT_IP_SECRETS: readonly string[];
}

/**
 * The headers relayed to the API: the browser's own, minus every `x-schoolhub-client-ip*`
 * header it sent, plus a signed client-IP pair when this server sits behind trusted proxies
 * and holds a key. The API then throttles login per browser instead of per dashboard task.
 */
export function authProxyHeaders(
  incoming: Headers,
  config: ClientIpConfig,
  nowSeconds: number = Date.now() / 1000,
): Headers {
  const headers = new Headers(incoming);
  for (const key of [...headers.keys()]) {
    if (key.startsWith(CLIENT_IP_HEADER_PREFIX)) headers.delete(key);
  }
  const [secret] = config.DASHBOARD_CLIENT_IP_SECRETS;
  const ip = clientIpFromForwardedFor(incoming.get("x-forwarded-for"), config.NUM_PROXIES);
  if (secret && ip) {
    const signed = signClientIp(ip, secret, nowSeconds);
    headers.set(CLIENT_IP_HEADER, signed.ip);
    headers.set(CLIENT_IP_SIGNATURE_HEADER, signed.signature);
  }
  return headers;
}
