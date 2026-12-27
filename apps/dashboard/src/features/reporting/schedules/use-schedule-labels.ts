"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";

import { humanizeSnakeCase } from "@/lib/helpers";
import type {
  ReportDeliveryStatus,
  ReportResultReason,
  ReportRunStatus,
  ReportScheduleFrequency,
  ReportSchedulePausedReason,
  ReportScheduleRecord,
} from "@/services";

/** 1 January 2024 was a Monday, `run_at.weekday` 0. */
const mondayPlus = (days: number) => new Date(Date.UTC(2024, 0, 1 + days));

/** The words for a schedule's times and results. `reporting-messages.types-check.ts` holds the
 * messages to the generated enums; a value newer than this build is shown humanised. */
export function useScheduleLabels() {
  const t = useTranslations("reporting.schedules");
  const locale = useLocale();

  return useMemo(() => {
    const named = (path: string, value: string) =>
      t.has(`${path}.${value}`) ? t(`${path}.${value}`) : humanizeSnakeCase(value);
    const weekday = (day: number) =>
      new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(mondayPlus(day));
    /** `07:30` as the locale writes a time of day. */
    const clock = (time: string) =>
      new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone: "UTC" }).format(
        new Date(`2024-01-01T${time}:00Z`),
      );

    return {
      weekday,
      frequency: (value: ReportScheduleFrequency) => named("frequency", value),
      /** "Every Monday at 7:30 AM", on the school's clock. */
      timing: ({ frequency, run_at }: Pick<ReportScheduleRecord, "frequency" | "run_at">) =>
        t(`timing.${frequency}`, {
          time: clock(run_at.time),
          weekday: weekday(run_at.weekday ?? 0),
          day: run_at.day ?? 1,
        }),
      runStatus: (value: ReportRunStatus) => named("runStatus", value),
      deliveryStatus: (value: ReportDeliveryStatus) => named("deliveryStatus", value),
      reason: (value: ReportResultReason) => named("reasons", value),
      pausedReason: (value: ReportSchedulePausedReason) => named("pausedReasons", value),
    };
  }, [t, locale]);
}
