"use client";

import { useLocale } from "next-intl";

import { formatDateTime } from "@/lib/helpers";
import { isTimeZone } from "@/lib/school-day";

export interface ScheduleTimeProps {
  instant: string;
  /** The schedule's own time zone, which is the school's. */
  timeZone: string;
}

/** A date and time on the school's clock, never the viewer's. */
export function ScheduleTime({ instant, timeZone }: ScheduleTimeProps) {
  const locale = useLocale();
  return (
    <time dateTime={instant}>
      {formatDateTime(instant, locale, isTimeZone(timeZone) ? timeZone : undefined)}
    </time>
  );
}
