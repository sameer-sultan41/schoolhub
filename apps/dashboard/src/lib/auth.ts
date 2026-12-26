import {
  type ApiClient,
  type ApiError,
  createAccessTokenStore,
  createApiClient,
  refreshAccessToken,
} from "@schoolhub/api-client";
import { endpoints } from "@/services/endpoints";
import { Cookies } from "./cookies";
import { getRuntimeConfig } from "./runtime-config";

/**
 * Dashboard auth wiring (auth-and-rbac.md §1).
 *
 * - The **access token** (15 min) lives in memory only — never localStorage, never a
 *   readable cookie — so an XSS bug cannot exfiltrate a long-lived credential.
 * - The **refresh token** (30 days, rotating) is an HttpOnly SameSite cookie set by the API.
 *   JavaScript never touches it; `credentials: "include"` is what sends it. Login, refresh,
 *   logout and change-password go through this app's own `/api/auth/*` proxy (see AUTH_PROXY_BASE_URL below)
 *   rather than calling the API directly, so the cookie is always same-origin.
 * - A 401 triggers exactly one refresh, shared across concurrent requests, then the original
 *   request replays. A refresh that comes back 401/403 means the session is over: clear
 *   state and bounce to /login. An impersonated session (ADR-0037) never refreshes: its 401
 *   ends it. A refresh that is throttled, 5xx or unreachable means
 *   nothing of the sort — that error propagates and the session is left intact.
 *
 * The same endpoints serve mobile clients, which send and receive the refresh token in JSON
 * (ADR-0065). This app never does: the API keeps the cookie's token out of every body.
 *
 * This file is transport/session INFRASTRUCTURE only — the `apiClient`/`authProxyClient`
 * instances, the in-memory token store, the 401 handler hook, and the session-cookie
 * helpers. The actual auth API calls (login/logout/fetchCurrentUser/restoreSession) live in
 * `@/services/modules/auth/auth-service.ts`, which imports the exports below — see
 * `src/services/endpoints.ts` for why that split exists.
 */

/** Mirrors the API's refresh-token lifetime (SIMPLE_JWT.REFRESH_TOKEN_LIFETIME). */
const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

/**
 * Set/cleared here, not by the API: once tenant subdomains are in play the dashboard's
 * own host (`<slug>.<platform-domain>`) is never the same host as the API's, so the API
 * would need an explicit cross-host `Domain` to share this cookie — which browsers
 * reject outright when the platform domain has no dot, as "localhost" does in local dev
 * (RFC 6265's public-suffix check treats a single-label host as its own effective TLD,
 * the same rule that blocks `Domain=.com`). Setting it from JS already running on
 * whichever host the browser is on sidesteps that entirely, in every environment.
 */
export function setSessionCookie(maxAgeSeconds: number = SESSION_COOKIE_MAX_AGE_SECONDS): void {
  document.cookie = `${Cookies.SESSION}=1; path=/; max-age=${maxAgeSeconds}; samesite=lax`;
}

export function clearSessionCookie(): void {
  document.cookie = `${Cookies.SESSION}=; path=/; max-age=0; samesite=lax`;
}

export const accessTokenStore = createAccessTokenStore();

/**
 * The second factor's pending challenge: `/auth/login`'s signed `mfa_token`, held in memory like
 * the access token (never storage a script can read) until `/auth/mfa:verify` spends it. A reload
 * drops it and the user signs in again; the server's challenge expires within minutes anyway
 * (`MFA_CHALLENGE_TTL_SECONDS`).
 */
let pendingMfaToken: string | null = null;
const mfaChallengeListeners = new Set<() => void>();

export const mfaChallengeStore = {
  get: (): string | null => pendingMfaToken,
  set(token: string | null): void {
    pendingMfaToken = token;
    mfaChallengeListeners.forEach((listener) => {
      listener();
    });
  },
  /** For `useSyncExternalStore`. */
  subscribe(listener: () => void): () => void {
    mfaChallengeListeners.add(listener);
    return () => {
      mfaChallengeListeners.delete(listener);
    };
  },
};

/** The `amr` value of an impersonated session's access token (ADR-0037). */
const IMPERSONATION_AMR = "impersonation";

/**
 * This tab's note that it held an impersonated session. A flag, never the token. It outlives the
 * token (a reload, or the session's end), so the tab never refreshes into the host's refresh
 * cookie, which is someone else's session, and says the session ended. It lasts until the tab
 * closes (`sessionStorage`) or a normal sign-in in it (`forgetImpersonatedTab`). Storage can be
 * unavailable (a private window); the token check still holds while the token does.
 */
const IMPERSONATED_TAB_KEY = "sh_impersonated";

function readTabFlag(): boolean {
  try {
    return window.sessionStorage.getItem(IMPERSONATED_TAB_KEY) === "1";
  } catch {
    return false;
  }
}

function writeTabFlag(on: boolean): void {
  try {
    if (on) {
      window.sessionStorage.setItem(IMPERSONATED_TAB_KEY, "1");
    } else {
      window.sessionStorage.removeItem(IMPERSONATED_TAB_KEY);
    }
  } catch {
    // Unavailable storage only loses the reload case: that tab then signs in as usual.
  }
}

/** Whether a JWT's `amr` claim says impersonation. Read only, never verified: UI routing; the API
 * checks the grant on every request. */
export function isImpersonationToken(token: string | null): boolean {
  const payload = token?.split(".")[1];
  if (!payload) return false;
  try {
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(json) as { amr?: unknown };
    return Array.isArray(claims.amr) && claims.amr.includes(IMPERSONATION_AMR);
  } catch {
    return false;
  }
}

/** Whether this tab's session is an impersonation: the token says so while there is one, and the
 * tab flag answers once it is gone (a reload, a 401, the end). */
export function isImpersonating(): boolean {
  const token = accessTokenStore.get();
  return token === null ? readTabFlag() : isImpersonationToken(token);
}

/** A normal sign-in in this tab: it is no longer an impersonated one. */
export function forgetImpersonatedTab(): void {
  writeTabFlag(false);
}

/**
 * Makes an exchanged impersonation token this tab's session: the token in memory, the proxy's
 * marker for exactly the grant's lifetime, and the tab flag. A pending sign-in challenge is
 * dropped, so nothing of a previous session is left beside it.
 */
export function startImpersonatedSession(access: string, expiresInSeconds: number): void {
  mfaChallengeStore.set(null);
  accessTokenStore.set(access, expiresInSeconds);
  setSessionCookie(expiresInSeconds);
  writeTabFlag(true);
}

/** Drops an impersonated session from this tab. The server ends the grant; this only forgets it.
 * The tab flag stays: a 401 still in flight must not refresh either. */
export function endImpersonatedSession(): void {
  accessTokenStore.clear();
  clearSessionCookie();
}

/** `impersonated`: the session that ended was an impersonation, so the tab goes to the ended page,
 * not to sign-in (ADR-0037). */
type UnauthorizedHandler = (error: ApiError, session: { impersonated: boolean }) => void;

let onUnauthorized: UnauthorizedHandler = () => {
  accessTokenStore.clear();
};

/** Lets the app shell redirect to /login when the session is truly over. */
export function setUnauthorizedHandler(handler: UnauthorizedHandler): void {
  onUnauthorized = handler;
}

/**
 * Same-origin path this app's `proxy.ts` relays to the real API's `/auth/*`. Login, refresh,
 * logout and change-password all read or write the refresh cookie, and must go through this proxy rather
 * than a direct cross-origin call to the API — see lib/auth-proxy.ts's header for why a
 * direct call would silently drop the cookie on a tenant subdomain.
 */
const AUTH_PROXY_BASE_URL = "/api/auth";

/**
 * The browser's API root, resolved per request: it is server env, known only once the layout
 * has rendered. Throws on the server, where the public root is the wrong one and the
 * in-memory access token does not exist; importing this module there stays harmless.
 */
function browserApiBaseUrl(): string {
  if (typeof window === "undefined") {
    throw new Error("apiClient is browser-only; server code calls the API with env.API_BASE_URL");
  }
  return getRuntimeConfig().apiBaseUrl;
}

/** Any session client's final 401: the session is over. */
function handleUnauthorized(error: ApiError): void {
  const impersonated = isImpersonating() || error.code === "impersonation_ended";
  if (impersonated) {
    endImpersonatedSession();
  } else {
    accessTokenStore.clear();
    clearSessionCookie();
  }
  onUnauthorized(error, { impersonated });
}

export const apiClient: ApiClient = createApiClient({
  baseUrl: browserApiBaseUrl,
  getAccessToken: () => accessTokenStore.get(),
  /**
   * No `.catch(() => null)` here, deliberately. `refreshAccessToken` returns `null` only
   * for a spent session and throws when the refresh could not be determined (a 429 from
   * `AuthEndpointThrottle`, a 5xx, a dropped connection). Swallowing the throw used to
   * clear a perfectly good session — reachable by a real user reloading twice or opening
   * a second tab under load, not just by test tooling. Letting it propagate keeps the
   * in-memory token, leaves the refresh cookie alone, and surfaces the real error.
   */
  refreshAccessToken: async () => {
    // An impersonated session has no refresh token (ADR-0037), and a refresh cookie on this host
    // belongs to another session: refreshing would swap identities. Its 401 is the end.
    if (isImpersonating()) return null;
    const refreshed = await refreshAccessToken({
      baseUrl: AUTH_PROXY_BASE_URL,
      path: endpoints.auth.refresh,
    });
    if (!refreshed) {
      accessTokenStore.clear();
      return null;
    }
    accessTokenStore.set(refreshed.accessToken, refreshed.expiresIn);
    return refreshed.accessToken;
  },
  onUnauthorized: handleUnauthorized,
});

/** Only for the cookie-bearing auth endpoints — see AUTH_PROXY_BASE_URL. */
export const authProxyClient: ApiClient = createApiClient({
  baseUrl: AUTH_PROXY_BASE_URL,
  getAccessToken: () => accessTokenStore.get(),
});

/** For the API's public endpoints: no token, no refresh and no sign-out on a 401, whoever is signed
 * in. Send its requests with `credentials: "omit"`, so no session cookie goes either. */
export const publicApiClient: ApiClient = createApiClient({ baseUrl: browserApiBaseUrl });

/**
 * For a signed-in call that must also carry the refresh cookie (change-password): through the
 * auth proxy, but with `apiClient`'s refresh and its handling of a session that is over.
 */
export const sessionProxyClient: ApiClient = createApiClient({
  baseUrl: AUTH_PROXY_BASE_URL,
  getAccessToken: () => accessTokenStore.get(),
  refreshAccessToken: () => apiClient.refresh(),
  onUnauthorized: handleUnauthorized,
});
