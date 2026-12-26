import { Regex } from "@/lib/regex";
import { isIsoDate, isUuid } from "@/lib/helpers";

/** What the transport modules (vehicles, drivers, routes, stops, assignments, settings) share. */

/** The query-key module every transport read lives under. One module, because a vehicle or driver
 * change also moves a route's cover status. */
export const TRANSPORT_QUERY_MODULE = "transport";
export const TRANSPORT_ACTIONS_COLUMN_ID = "actions";
/** Pages read for an allocate picker, 100 rows each. */
export const TRANSPORT_OPTIONS_MAX_PAGES = 10;

/** A select's "none" option, stored as `""`. */
export const NO_PICK = "none";

/** An expiry within this many days shows as due soon. */
export const EXPIRY_WARNING_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE_LENGTH = 10;

/** `day` (`YYYY-MM-DD`) plus `days`, as `YYYY-MM-DD`. */
export function addIsoDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, ISO_DATE_LENGTH);
}

/** The last day that counts as due soon on `today`: a list's `*_expiry__lte` value. */
export function expiryWarningLimit(today: string): string {
  return addIsoDays(today, EXPIRY_WARNING_DAYS);
}

export type ExpiryState = "expired" | "due" | "valid";

/** Where an expiry date stands on `today`. A document is still good on its last day, as the
 * server counts a licence. */
export function expiryState(expiry: string, today: string): ExpiryState {
  if (expiry < today) return "expired";
  return expiry <= expiryWarningLimit(today) ? "due" : "valid";
}

/** A URL filter over an enum; `""` (the default) is no filter. */
export function enumUrlFilter(values: readonly string[]) {
  return { default: "", isValid: (value: string) => values.includes(value) };
}

/** A URL filter over a record id; `""` is no filter. */
export const UUID_URL_FILTER = { default: "", isValid: isUuid };

/** `value` as the enum it was checked against (`enumUrlFilter`), `undefined` for no filter. */
export function enumFilter<T extends string>(values: readonly T[], value: string): T | undefined {
  return values.find((candidate) => candidate === value);
}

/** A blank form field as the `null` that clears a nullable column. */
export const blankToNull = (value: string): string | null => (value === "" ? null : value);

const ISO_MONTH_LENGTH = 7;

/** A date as the `YYYY-MM` a month input holds; `""` for none. */
export const isoToMonth = (value: string | null): string =>
  (value ?? "").slice(0, ISO_MONTH_LENGTH);

/** A month input's value as the first of that month; `null` when blank. */
export const monthToIso = (value: string): string | null => (value === "" ? null : `${value}-01`);

/** Whether `value` is blank or a money amount the API takes. */
export const isBlankOrMoney = (value: string) => value === "" || Regex.MONEY_AMOUNT.test(value);

/** Whether `value` is blank or a `YYYY-MM-DD` date. */
export const isBlankOrDate = (value: string) => value === "" || Regex.ISO_DATE.test(value);

/** Whether `value` is blank or a `YYYY-MM` month. */
export const isBlankOrMonth = (value: string) => value === "" || isIsoDate(`${value}-01`);
