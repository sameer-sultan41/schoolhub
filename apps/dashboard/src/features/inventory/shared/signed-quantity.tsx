"use client";

import { useLocale } from "next-intl";

import { formatDecimal } from "@/lib/format-decimal";
import { toHundredths } from "@/services/shared/quantity";

export interface SignedQuantityProps {
  value: string;
  /** Left out where the unit is named elsewhere. */
  unit?: string;
}

/** A change to a balance, its plus shown as well as its minus; kept left to right in Urdu so the
 * sign stays with its number. */
export function SignedQuantity({ value, unit }: SignedQuantityProps) {
  const locale = useLocale();
  const sign = (toHundredths(value) ?? 0) > 0 ? "+" : "";
  return (
    <bdi dir="ltr" className="tabular-nums">
      {sign}
      {formatDecimal(locale, value)}
      {unit !== undefined && ` ${unit}`}
    </bdi>
  );
}
