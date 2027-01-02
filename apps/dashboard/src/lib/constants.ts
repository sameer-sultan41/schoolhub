/** Fallback shown wherever a tenant name would otherwise go before one is known (e.g. the
 * unauthenticated shell, or the browser tab title). */
export const PLATFORM_NAME = "SchoolHub";

/** Mirrors Tailwind's `md` breakpoint (unchanged in this repo's config). Named so a future
 * breakpoint change has one place to update instead of a silent drift between the two. */
export const TABLET_BREAKPOINT_PX = 768;

/**
 * Query cache durations. Each name reflects what the duration actually governs, even
 * where two happen to share a numeric value today (SESSION_QUERY_STALE_TIME_MS and
 * DEFAULT_QUERY_GC_TIME_MS) — coincidence, not a shared concern, so they stay separate
 * constants rather than one that would misrepresent either call site if it changed.
 */
export const DEFAULT_QUERY_STALE_TIME_MS = 30_000;
export const DEFAULT_QUERY_GC_TIME_MS = 5 * 60_000;
export const SESSION_QUERY_STALE_TIME_MS = 5 * 60_000;
export const TENANT_QUERY_STALE_TIME_MS = 10 * 60_000;
/** How often a visible tab re-reads its unread count, until the event stream pushes it. */
export const UNREAD_COUNT_POLL_MS = 5 * 60_000;

/**
 * Debounce window for every list screen's search input — long enough to skip most
 * keystrokes, short enough that the result still feels live.
 *
 * One constant rather than the per-module copies students and staff each kept: the
 * feel of a search box is a property of the app, not of the roster it happens to be
 * searching, and two constants meant two places to change it and one place to forget.
 */
export const SEARCH_DEBOUNCE_MS = 300;

/** Query-string keys a directory list keeps its view in (`useDataGridUrlState`). Filter keys
 * are per screen and live in that module's constants. */
export const LIST_URL_KEYS = {
  search: "search",
  sort: "sort",
  page: "page",
  pageSize: "page_size",
  hidden: "hidden",
} as const;

/** `sort` value for "explicitly unsorted", for a list whose default sort isn't empty. */
export const SORT_NONE = "none";

/** Filter value for "no filter", for a filter whose default is a real value (e.g. `active`). */
export const FILTER_ALL = "all";

/** Rows per page a list starts at; one of `DATA_GRID_PAGE_SIZES`. */
export const DEFAULT_LIST_PAGE_SIZE = 10;

/** File types every bulk-import dialog accepts — the `accept` value for its file input,
 * matching what the importers parse server-side (`apps/api/core/imports/`). */
export const IMPORT_FILE_EXTENSIONS = ".csv,.xlsx";

/** A year: a language choice is not a session, and should outlive one. */
export const LOCALE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export const HTTP_STATUS_FORBIDDEN = 403;
export const HTTP_STATUS_NOT_FOUND = 404;

/** The status of a request that lost a race with another change (`ApiError.status`): e.g. a
 * promotion batch that moved on while its screen was open. */
export const HTTP_STATUS_CONFLICT = 409;
export const HTTP_STATUS_UNPROCESSABLE = 422;

/** The API's 403 code for a module or feature the school has switched off
 * (`core/api/exceptions.py` `ModuleDisabled`). */
export const MODULE_DISABLED_CODE = "module_disabled";

/** What a table cell or detail line shows for a value that isn't set. */
export const EMPTY_VALUE = "—";
