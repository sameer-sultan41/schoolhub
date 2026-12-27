"use client";

import { useTranslations } from "next-intl";
import { Pause, Play } from "lucide-react";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { RowIconButton } from "@/features/admissions/row-icon-button";
import { useCurrentUser } from "@/hooks/use-current-user";
import type { ReportScheduleRecord } from "@/services";
import { scheduleActions, type ScheduleAction } from "./schedule-access";

export interface ScheduleRowActionsProps {
  schedule: ReportScheduleRecord;
  onAction: (action: ScheduleAction, schedule: ReportScheduleRecord) => void;
}

/** A schedule's actions. Pause turns into Resume in place, so the focus stays on it. */
export function ScheduleRowActions({ schedule, onAction }: ScheduleRowActionsProps) {
  const t = useTranslations("reporting.schedules.actions");
  const { data: user } = useCurrentUser();
  const can = scheduleActions(user, schedule);
  const name = schedule.saved_report_name;
  const toggle = can.pause ? "pause" : "resume";

  return (
    <div className="flex items-center gap-1">
      {can[toggle] && (
        <RowIconButton
          label={t(`${toggle}Row`, { name })}
          icon={toggle === "pause" ? Pause : Play}
          onClick={() => {
            onAction(toggle, schedule);
          }}
        />
      )}
      <RowEditRemoveActions
        editLabel={can.edit ? t("editRow", { name }) : undefined}
        onEdit={() => {
          onAction("edit", schedule);
        }}
        removeLabel={can.delete ? t("deleteRow", { name }) : undefined}
        onRemove={() => {
          onAction("delete", schedule);
        }}
      />
    </div>
  );
}
