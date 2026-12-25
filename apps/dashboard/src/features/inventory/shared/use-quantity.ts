"use client";

import { useCallback } from "react";
import { useLocale } from "next-intl";

import { formatDecimal } from "@/lib/format-decimal";

/** A stable formatter of a quantity with its unit, in the viewer's number format: "2.5 box". */
export function useQuantity() {
  const locale = useLocale();
  return useCallback(
    (value: string, unit: string) => `${formatDecimal(locale, value)} ${unit}`,
    [locale],
  );
}
