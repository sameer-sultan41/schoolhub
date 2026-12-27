"use client";

import { useTranslations } from "next-intl";
import { Badge, BadgeDot } from "@schoolhub/ui";

import { enumBadge } from "@/lib/enum-label";
import type { ReportRunStatus, ReportScheduleRecord } from "@/services";
import { ScheduleTime } from "./schedule-time";
import { useScheduleLabels } from "./use-schedule-labels";

export const RUN_STATUS_VARIANT: Record<
  ReportRunStatus,
  "info" | "success" | "destructive" | "warning"
> = {
  running: "info",
  succeeded: "success",
  failed: "destructive",
  skipped: "warning",
};

/** Whether a schedule sends. */
export function ScheduleBadge({ schedule }: { schedule: ReportScheduleRecord }) {
  const t = useTranslations("reporting.schedules");
  return (
    <Badge variant={schedule.is_active ? "success" : "warning"} appearance="light">
      <BadgeDot />
      {t(schedule.is_active ? "active" : "paused")}
    </Badge>
  );
}

/** Whether a schedule sends, and why not when it does not. */
export function ScheduleState({ schedule }: { schedule: ReportScheduleRecord }) {
  const labels = useScheduleLabels();

  return (
    <div className="flex max-w-xs flex-col items-start gap-1">
      <ScheduleBadge schedule={schedule} />
      {schedule.paused_reason !== null && (
        <span className="text-xs text-muted-foreground">
          {labels.pausedReason(schedule.paused_reason)}
        </span>
      )}
    </div>
  );
}

/** When a schedule last ran and how it ended. */
export function LastRun({ schedule }: { schedule: ReportScheduleRecord }) {
  const t = useTranslations("reporting.schedules");
  const labels = useScheduleLabels();
  const { last_run_at: lastRunAt, last_run_status: status } = schedule;

  if (lastRunAt === null || status === null) return t("neverRun");
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge variant={enumBadge(RUN_STATUS_VARIANT, status, "info")} appearance="light">
        {labels.runStatus(status)}
      </Badge>
      <span className="text-xs text-muted-foreground">
        <ScheduleTime instant={lastRunAt} timeZone={schedule.timezone} />
      </span>
    </div>
  );
}

/** When a schedule sends next, or why no time is set. */
export function NextRun({ schedule }: { schedule: ReportScheduleRecord }) {
  const t = useTranslations("reporting.schedules");

  if (schedule.next_run_at !== null) {
    return <ScheduleTime instant={schedule.next_run_at} timeZone={schedule.timezone} />;
  }
  return t(schedule.is_active ? "noLaterTerm" : "nextWhilePaused");
}
