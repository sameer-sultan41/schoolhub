"use client";

import { useSchoolDate } from "@/hooks/use-school-time-zone";

/** The day `instant` falls on at the school. A table's columns print a date with this, not with
 * the hook: the hook's function changes when the settings load, which would remount every cell. */
export function SchoolDate({ instant }: { instant: string }) {
  return useSchoolDate()(instant);
}
