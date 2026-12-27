import type { SortingState } from "@tanstack/react-table";
import { format, formatDistanceToNow, parseISO } from "date-fns";
import { enUS } from "date-fns/locale";
import type { Locale } from "date-fns";
import { isSupportedLocale, type SupportedLocale } from "./locale";
import { Regex } from "./regex";

/**
 * Small, generic helpers shared across modules — the one intentional exception to this
 * `lib/` directory's usual one-file-per-concern convention (`host.ts`, `stable-signed-url.ts`,
 * `query-client.ts`, …). A helper earns a place here only once it's generic (not tied to
 * one module's domain, e.g. staff) and used in more than one place; a module-specific one
 * belongs next to that module instead.
 */

/**
 * First + last initial from a full name, e.g. "Jane Doe" -> "JD". Falls back to the
 * first two letters of a single-word name, or "?" for an empty/whitespace-only one.
 *
 * Generic, not staff-specific: renders the initials fallback for whichever user is
 * signed in (`shell/partials/topbar/user-dropdown-menu.tsx`) as much as for a staff
 * record's own avatar (`staff/staff-directory-table.tsx`, `staff-detail-sheet.tsx`,
 * `staff-form-dialog.tsx`) — what shows while a photo loads, and whenever it fails to
 * (an expired link, a deleted object).
 */
export function getInitials(name: string): string {
  const [first, ...rest] = name.trim().split(Regex.WHITESPACE).filter(Boolean);
  if (!first) return "?";
  const last = rest.at(-1);
  return last ? `${first[0]}${last[0]}`.toUpperCase() : first.slice(0, 2).toUpperCase();
}

/**
 * Keeps one signed storage link per object while it is still comfortably valid.
 *
 * Every API response signs photo links afresh (a new `X-Amz-Date`, so a new URL), which
 * would swap every avatar's `src` on each refetch: Radix Avatar unmounts the image while
 * the new URL loads — a blink to initials — and the browser cache, keyed by the full URL,
 * misses and downloads the photo again. Returning the link already in use for the same
 * object avoids both until it nears expiry.
 *
 * Generic, not staff-specific: called for the signed-in user's own avatar
 * (`shell/partials/topbar/user-dropdown-menu.tsx`) as much as for a staff record's
 * (`staff/staff-directory-table.tsx`, `staff-form-dialog.tsx`).
 */

/** Adopt a fresh link once the one in use has less than this left. */
const MIN_REMAINING_MS = 5 * 60_000;

/** `origin + path` (the object) → the signed link currently in use for it. */
const inUse = new Map<string, string>();

/** When a SigV4 link stops working, or `null` if it isn't one (e.g. a test placeholder). */
function expiresAt(url: URL): number | null {
  const signedAt = url.searchParams.get("X-Amz-Date"); // e.g. 20260924T180939Z
  const ttlSeconds = Number(url.searchParams.get("X-Amz-Expires"));
  const parts = signedAt?.match(Regex.SIGNED_AT_TIMESTAMP);
  if (!parts || !Number.isFinite(ttlSeconds)) return null;
  // The regex guarantees all six groups; the defaults only satisfy noUncheckedIndexedAccess.
  const [year = 0, month = 1, day = 1, hour = 0, minute = 0, second = 0] = parts
    .slice(1)
    .map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second) + ttlSeconds * 1000;
}

/** Drops every entry whose cached link has already crossed the same "adopt fresh"
 * threshold a lookup would — an object nobody has asked about in a while (a photo
 * removed from view, a staff member no longer in any loaded page) never gets its own
 * removal path, so each call opportunistically sweeps rather than only ever growing. */
function evictStale(now: number): void {
  for (const [object, url] of inUse) {
    const expiry = expiresAt(new URL(url));
    if (expiry !== null && expiry - now <= MIN_REMAINING_MS) inUse.delete(object);
  }
}

export function stableSignedUrl(url: string | null, now: number = Date.now()): string | null {
  if (!url) return url;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }
  evictStale(now);
  const object = `${parsed.origin}${parsed.pathname}`;
  const previous = inUse.get(object);
  if (previous) {
    const previousExpiry = expiresAt(new URL(previous));
    if (previousExpiry !== null && previousExpiry - now > MIN_REMAINING_MS) return previous;
  }
  inUse.set(object, url);
  return url;
}

/** "3 days ago" rather than a raw ISO timestamp. Shared by students and staff, each of
 * which renders a record's `updated_at` this way on its own detail view/directory row. */
export function formatLastUpdated(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return formatDistanceToNow(parsed, { addSuffix: true });
}

/** date-fns' own `Locale` object for each locale this app ships. date-fns has no Urdu
 * locale at all (`date-fns/locale` exports no `ur`), so `ur` falls back to `enUS` —
 * that only changes which language month/day names and relative-time phrasing render
 * in, never which calendar date or instant is computed. */
const DATE_FNS_LOCALES: Record<SupportedLocale, Locale> = {
  en: enUS,
  ur: enUS,
};

/** Resolves a next-intl locale (e.g. `useLocale()`) to date-fns' own `Locale` object,
 * so `formatDate` can render in the viewer's language instead of always defaulting to
 * English regardless of the active locale. Falls back to `enUS` for anything this app
 * doesn't ship (including no locale at all). */
function resolveDateFnsLocale(locale: string): Locale {
  return isSupportedLocale(locale) ? DATE_FNS_LOCALES[locale] : enUS;
}

/** A longer, absolute rendering ("January 5, 2026") — distinct from `formatLastUpdated`'s
 * relative one. Used for a fixed date that should read as a calendar date, not an elapsed
 * time (a staff member's joining date/date of birth; a document's expiry date).
 *
 * Takes the viewer's locale (e.g. from `useLocale()`) so the month name renders in their
 * language rather than always English — a caller with no locale context gets "en".
 *
 * Parses with `parseISO`, not `new Date()`: a date-only field (a `DateField` like a
 * document's `expires_at`, e.g. "2026-01-05", with no time or timezone component) has no
 * real instant to anchor to, but `new Date()` still treats the bare string as UTC
 * midnight per the ECMA-262 Date Time String Format — `format()` then renders that UTC
 * instant in the browser's LOCAL zone, which reads one calendar day early for every
 * viewer west of UTC (the Americas). `parseISO` parses the same date-only string as LOCAL
 * midnight instead, which is the correct reading for a field with no time of its own. */
export function formatDate(value: string, locale: string = "en"): string {
  const parsed = parseISO(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : format(parsed, "PPP", { locale: resolveDateFnsLocale(locale) });
}

/** The month a `YYYY-MM-DD` date falls in ("November 2026"); the raw value when it isn't a date. */
export function formatMonth(value: string, locale: string): string {
  const parsed = parseISO(value);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(parsed);
}

/** The instant a `YYYY-MM-DD` day (plus `addDays`) starts at in the viewer's time zone, as an
 * offset-aware ISO string. A day's exclusive upper bound is `localMidnight(day, 1)` (L60). */
export function localMidnight(day: string, addDays = 0): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Number(year), Number(month) - 1, Number(date) + addDays).toISOString();
}

/** An API timestamp as a date and time ("Aug 1, 2026, 9:00 AM") in `timeZone`, or on the viewer's
 * own clock without one; the raw value when it isn't a date. */
export function formatDateTime(value: string, locale: string, timeZone?: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(
        date,
      );
}

/** Humanizes an unlabelled snake_case value, e.g. "on_leave" -> "On leave". Shared by
 * staff (employment fields) and available to any future module with the same need. */
export function humanizeSnakeCase(value: string): string {
  const spaced = value.replace(Regex.UNDERSCORE, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** Whether `value` is a canonical UUID — how a filter read from the URL is checked before
 * it is sent to the API as a record id. */
export function isUuid(value: string): boolean {
  return Regex.UUID.test(value);
}

/** The first 10 characters of an ISO timestamp are its date. */
const ISO_DATE_LENGTH = 10;

/** Whether `value` is a real `YYYY-MM-DD` calendar date (`2026-13-45` and `2026-02-30` are
 * not) — how a date filter read from the URL is checked before it is sent to the API. */
export function isIsoDate(value: string): boolean {
  if (!Regex.ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  // V8 rolls a day past the month's end over (Feb 30 -> Mar 2), so the round trip must match.
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, ISO_DATE_LENGTH) === value;
}

/**
 * Today's date as `YYYY-MM-DD`, in UTC. It matches the server where a module still uses the UTC date
 * (attendance, teacher allocations, fees, timetable). Transport and others use the school's local
 * date (`Tenant.local_date()`, L158), which the dashboard cannot work out without its timezone, so
 * there this is a day behind for the first hours of the day in a school ahead of UTC.
 */
export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, ISO_DATE_LENGTH);
}

/** Today's `YYYY-MM-DD` in `timeZone`, or `undefined` for a zone the browser does not know. */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): string | undefined {
  try {
    const parts = new Intl.DateTimeFormat("en", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  } catch {
    return undefined;
  }
}

const decimalFormats = new Map<string, Intl.NumberFormat>();

/**
 * A number formatter for `locale` with at most `fractionDigits` decimals, or exactly that many
 * when `fixed` (a rate: "40.0"). Built once per locale and shape and then reused, so a table
 * formatting a column cell by cell doesn't construct one per cell.
 */
export function decimalFormat(
  locale: string,
  fractionDigits: number,
  { fixed = false }: { fixed?: boolean } = {},
): Intl.NumberFormat {
  const key = `${locale}|${String(fractionDigits)}|${String(fixed)}`;
  let formatter = decimalFormats.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      minimumFractionDigits: fixed ? fractionDigits : 0,
      maximumFractionDigits: fractionDigits,
    });
    decimalFormats.set(key, formatter);
  }
  return formatter;
}

/**
 * Copies `from[camelKey]` to `to[snakeKey]` for each pair in `fields`, when
 * `include(value)` says to — the shape a module's `to<Domain>Body`/
 * `to<Domain>QueryParams` helpers need, just with a different `include` predicate and
 * field list each. `to` is mutated in place so a caller can seed it with
 * always-present fields first.
 */
export function copyMappedFields<T extends object>(
  from: T,
  fields: ReadonlyArray<readonly [keyof T, string]>,
  include: (value: T[keyof T]) => boolean,
  to: Record<string, unknown>,
): void {
  for (const [camelKey, snakeKey] of fields) {
    const value = from[camelKey];
    if (include(value)) to[snakeKey] = value;
  }
}

/** Whether `value` is a whole number (digits only, no sign or decimals) from `min` to `max`. */
export function isWholeNumberInRange(value: string, min: number, max: number): boolean {
  const trimmed = value.trim();
  if (!Regex.NON_NEGATIVE_INTEGER.test(trimmed)) return false;
  const number = Number(trimmed);
  return number >= min && number <= max;
}

/** A `PATCH` body: `input`'s fields minus the `undefined` ones (`null` stays, to clear a column). */
export function withoutUndefined(input: object): Record<string, unknown> {
  const entries: [string, unknown][] = Object.entries(input);
  return Object.fromEntries(entries.filter(([, value]) => value !== undefined));
}

/** An edit's `PATCH` body: the fields of `next` whose value differs from the one in `before`, so
 * the save can't undo someone else's change to another field. Build both the same way, as the API
 * takes them. Values are compared with `===`: not for arrays or objects. */
export function changedFields<T extends object>(next: T, before: T): Partial<T> {
  const changes: Partial<T> = {};
  for (const field of Object.keys(next) as (keyof T)[]) {
    if (next[field] !== before[field]) changes[field] = next[field];
  }
  return changes;
}

/**
 * A grid's sort as the list endpoint's `?ordering=` value: the first sort's API field from
 * `sortFieldMap` (column id -> field), with a `-` prefix when descending. `undefined` (the
 * param is omitted) for no sort, or a column id the map has no field for, so the query never
 * carries the literal text "undefined".
 */
export function toOrdering(
  sorting: SortingState,
  sortFieldMap: Readonly<Record<string, string>>,
): string | undefined {
  const sort = sorting[0];
  if (!sort) return undefined;
  const field = sortFieldMap[sort.id];
  return field ? `${sort.desc ? "-" : ""}${field}` : undefined;
}

/**
 * Starts a browser download of `url` by clicking a transient anchor.
 *
 * Not `window.open`: callers fetch a signed URL first, and that awaited request can outlive
 * the short window after a click in which a browser still allows a popup, so the open would
 * be blocked. `filename` is a same-origin hint only — for a cross-origin storage URL the
 * browser ignores it and the file is named by `core/files`' `Content-Disposition` header.
 */
export function downloadFile(url: string, filename?: string): void {
  const link = document.createElement("a");
  link.href = url;
  if (filename) link.download = filename;
  link.click();
}

/**
 * Saves an in-memory `Blob` as `filename` (a streamed PDF fetched with the bearer token, where
 * a bare anchor would send no `Authorization` header). The object URL is revoked just after the
 * click.
 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  downloadFile(url, filename);
  // Deferred a tick: revoking inside the click can cancel the download in Safari.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

/** The browser's `datetime-local` value is `YYYY-MM-DDTHH:mm`: its first 16 characters. */
const DATETIME_LOCAL_LENGTH = 16;

/** An API timestamp -> a `datetime-local` input's value, in the viewer's own time zone. */
export function isoToLocalInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, DATETIME_LOCAL_LENGTH);
}

/** A `datetime-local` value (local wall time) -> an ISO instant, or `null` when blank or invalid. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** A `date` input's value is `YYYY-MM-DD`: a `datetime-local` value's first 10 characters. */
export const DATE_INPUT_LENGTH = 10;

/** An API timestamp -> a `date` input's value: the local calendar day it falls on. */
export function isoToLocalDate(value: string | null | undefined): string {
  return isoToLocalInput(value).slice(0, DATE_INPUT_LENGTH);
}

/** A `date` value -> the API's timestamp of that day's local midnight, or `null` when blank or
 * invalid. A bare `YYYY-MM-DD` would parse as UTC midnight, so the time is added to read it as
 * local. Wall-clock values use the browser's zone, not the school's (`docs/deferred-work.md`). */
export function localDateToIso(value: string): string | null {
  return value === "" ? null : localInputToIso(`${value}T00:00`);
}
