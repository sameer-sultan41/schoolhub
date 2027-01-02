import { EMPTY_VALUE } from "@/lib/constants";
import { decimalFormat } from "@/lib/helpers";

/** A headline count in the page's language; a dash, not a zero, for one that is unavailable. */
export function formatCount(locale: string, value: number | null): string {
  return value === null ? EMPTY_VALUE : decimalFormat(locale, 0).format(value);
}
