"use client";

import { useSyncExternalStore } from "react";

import { todayInZone } from "@/lib/school-day";

/** How often an open page checks whether the day has changed. */
export const DAY_CHECK_MS = 30_000;

/** A timer for the exact midnight would be late after the computer sleeps, so this checks often. */
function subscribe(onCheck: () => void) {
  const timer = setInterval(onCheck, DAY_CHECK_MS);
  return () => {
    clearInterval(timer);
  };
}

/** Today's `YYYY-MM-DD` in `timeZone` (the browser's when undefined). A page left open past
 * midnight renders again with the new day. */
export function useTodayInZone(timeZone: string | undefined): string {
  const read = () => todayInZone(timeZone);
  return useSyncExternalStore(subscribe, read, read);
}
