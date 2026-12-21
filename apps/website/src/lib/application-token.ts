/**
 * The applicant's session token (admissions D5), on the browser side.
 *
 * It lives only in `sessionStorage` (this tab, gone when it closes) and in the tracking page's
 * URL fragment, which no server, CDN log or `Referer` ever sees. Never a cookie, a query string
 * or `localStorage`; it reaches the API only as the `X-Application-Token` header.
 */

const STORAGE_PREFIX = "schoolhub:admissions:token:";

/** The tracking page; the token rides in the fragment (`#t=`), never the path or query. */
export const TRACKING_PATH = "/admissions/track";
export const TRACKING_TOKEN_PARAM = "t";

function storageKey(tenantSlug: string): string {
  return `${STORAGE_PREFIX}${tenantSlug}`;
}

/** The school's stored token, or null; storage that refuses (private mode) reads as none. */
export function readApplicationToken(tenantSlug: string): string | null {
  try {
    return window.sessionStorage.getItem(storageKey(tenantSlug));
  } catch {
    return null;
  }
}

export function storeApplicationToken(tenantSlug: string, token: string): void {
  try {
    window.sessionStorage.setItem(storageKey(tenantSlug), token);
  } catch {
    // Without storage the draft lives only in this page; the confirmation still shows the link.
  }
}

export function clearApplicationToken(tenantSlug: string): void {
  try {
    window.sessionStorage.removeItem(storageKey(tenantSlug));
  } catch {
    // Nothing stored, nothing to clear.
  }
}

/** The tracking page's link for `token`, carried in the fragment. */
export function trackingHref(token: string): string {
  return `${TRACKING_PATH}#${TRACKING_TOKEN_PARAM}=${encodeURIComponent(token)}`;
}
