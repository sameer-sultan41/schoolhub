import { Regex } from "@/lib/regex";

/**
 * Stock quantities: decimal strings on the wire, whole hundredths while they are compared or
 * added, so no float error reaches a balance.
 */

const HUNDREDTHS = 100;
const SIGNED_QUANTITY = /^(-?)(\d{1,10})(?:\.(\d{1,2}))?$/;

/** A decimal string as whole hundredths; `null` for blank or malformed text. */
export function toHundredths(value: string): number | null {
  const match = SIGNED_QUANTITY.exec(value.trim());
  if (!match) return null;
  const size = Number(match[2]) * HUNDREDTHS + Number((match[3] ?? "").padEnd(2, "0"));
  // `|| 0`: "-0.00" is zero, not the negative zero that would print a sign.
  return (match[1] === "-" ? -size : size) || 0;
}

/** Whole hundredths as the API's decimal string (`-250` -> "-2.50"). */
export function fromHundredths(hundredths: number): string {
  const size = Math.abs(hundredths);
  const whole = Math.trunc(size / HUNDREDTHS);
  const text = `${String(whole)}.${String(size - whole * HUNDREDTHS).padStart(2, "0")}`;
  return hundredths < 0 ? `-${text}` : text;
}

/** The sum of the API's decimal strings. */
export function addQuantities(...values: readonly string[]): string {
  return fromHundredths(values.reduce((sum, value) => sum + (toHundredths(value) ?? 0), 0));
}

/** `quantity` with its sign turned. */
export function negateQuantity(quantity: string): string {
  return fromHundredths(-(toHundredths(quantity) ?? 0));
}

/** A typed quantity of zero or more, as a `numeric(12,2)` column takes it. */
export function isQuantity(value: string): boolean {
  return Regex.MONEY_AMOUNT.test(value.trim());
}

export function isPositiveQuantity(value: string): boolean {
  return isQuantity(value) && (toHundredths(value) ?? 0) > 0;
}

/** The API's decimal string as a person types it: "5.00" -> "5", "2.50" -> "2.5". */
export function toQuantityInput(value: string): string {
  return value.includes(".") ? value.replace(/\.?0+$/, "") : value;
}
