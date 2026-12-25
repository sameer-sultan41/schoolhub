"use client";

import { useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";

import { isModuleDisabled } from "@/features/hr/shared/is-module-disabled";

/**
 * Whether the school has an insight off, learned from its last answer. Remembered while the next
 * request runs (another campus or page), so a hidden panel does not come back as it loads, and
 * forgotten once the list is served.
 */
export function useIsInsightOff(
  query: Pick<UseQueryResult, "error" | "isSuccess" | "isPlaceholderData">,
): boolean {
  const [wasOff, setWasOff] = useState(false);
  const isServed = query.isSuccess && !query.isPlaceholderData;
  const isOff = isModuleDisabled(query.error) || (wasOff && !isServed);
  // React's "store the previous value in state" pattern, as in `useJobWatch`.
  if (isOff !== wasOff) setWasOff(isOff);
  return isOff;
}
