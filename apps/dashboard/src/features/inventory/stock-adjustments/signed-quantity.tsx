"use client";

import { useQuantity } from "@/features/inventory/shared/use-quantity";
import { toHundredths } from "@/services/shared/quantity";

export interface SignedQuantityProps {
  value: string;
  unit: string;
}

/** A change to a balance, its plus shown as well as its minus; kept left to right in Urdu so the
 * sign stays with its number. */
export function SignedQuantity({ value, unit }: SignedQuantityProps) {
  const quantity = useQuantity();
  const sign = (toHundredths(value) ?? 0) > 0 ? "+" : "";
  return (
    <bdi dir="ltr" className="tabular-nums">
      {sign}
      {quantity(value, unit)}
    </bdi>
  );
}
