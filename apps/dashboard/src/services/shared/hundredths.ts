/**
 * Sums over the API's decimal strings, for totals and limits a form shows before the server has
 * answered. Whole hundredths in a `bigint`: a quantity times a price can pass the largest number
 * that stays exact. Never sent; the server works out its own totals.
 */

const TWO_DECIMALS = /^(\d+)(?:\.(\d{1,2}))?$/;

/** A typed or stored amount as whole hundredths; `null` for blank or malformed text. */
export function toHundredths(value: string): bigint | null {
  const match = TWO_DECIMALS.exec(value.trim());
  if (!match) return null;
  return BigInt((match[1] ?? "") + (match[2] ?? "").padEnd(2, "0"));
}

/** Whole hundredths back as a decimal string with two decimals; not below zero. */
export function fromHundredths(value: bigint): string {
  const digits = value.toString().padStart(3, "0");
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

/** The product of two amounts in hundredths, rounded half up to a hundredth as the API does. */
export function multiplyHundredths(left: bigint, right: bigint): bigint {
  return (left * right + 50n) / 100n;
}

/** `value` with exactly two decimals, so `10` and `10.00` compare equal; malformed text as it is. */
export function normalizeDecimal(value: string): string {
  const hundredths = toHundredths(value);
  return hundredths === null ? value.trim() : fromHundredths(hundredths);
}
