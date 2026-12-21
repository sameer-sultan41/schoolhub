/**
 * The applicant's session token (admissions D5), on the browser side.
 *
 * It lives only in `sessionStorage` (this tab, gone when it closes) and in the tracking page's
 * URL fragment, which no server, CDN log or `Referer` ever sees. Never a cookie, a query string
 * or `localStorage`; it reaches the API only as the `X-Application-Token` header.
 */

/** The apply form's draft token and the tracking page's token are separate slots. */
const DRAFT_PREFIX = "schoolhub:admissions:token:";
const TRACKING_PREFIX = "schoolhub:admissions:tracking:";

/** The tracking page; the token rides in the fragment (`#t=`), never the path or query. */
export const TRACKING_PATH = "/admissions/track";
export const TRACKING_TOKEN_PARAM = "t";

/** One token slot per purpose and school: read, store and clear it, tolerating refused storage. */
function tokenSlot(prefix: string) {
  const key = (tenantSlug: string) => `${prefix}${tenantSlug}`;
  return {
    /** The school's stored token, or null; storage that refuses (private mode) reads as none. */
    read: (tenantSlug: string): string | null => {
      try {
        return window.sessionStorage.getItem(key(tenantSlug));
      } catch {
        return null;
      }
    },
    store: (tenantSlug: string, token: string): void => {
      try {
        window.sessionStorage.setItem(key(tenantSlug), token);
      } catch {
        // Without storage the token lives only in this page; the link still carries it.
      }
    },
    clear: (tenantSlug: string): void => {
      try {
        window.sessionStorage.removeItem(key(tenantSlug));
      } catch {
        // Nothing stored, nothing to clear.
      }
    },
  };
}

const draftSlot = tokenSlot(DRAFT_PREFIX);
const trackingSlot = tokenSlot(TRACKING_PREFIX);

export const readApplicationToken = draftSlot.read;
export const storeApplicationToken = draftSlot.store;
export const clearApplicationToken = draftSlot.clear;

export const readTrackingToken = trackingSlot.read;
export const storeTrackingToken = trackingSlot.store;
export const clearTrackingToken = trackingSlot.clear;

/** The tracking page's link for `token`, carried in the fragment. */
export function trackingHref(token: string): string {
  return `${TRACKING_PATH}#${TRACKING_TOKEN_PARAM}=${encodeURIComponent(token)}`;
}
